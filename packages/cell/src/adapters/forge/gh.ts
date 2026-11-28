import { z } from 'zod';
import {
  composeDescription,
  fitTitle,
  recordedTitleOf,
  titleFor,
} from '../../domain/description.ts';
import { WIP_TITLE } from '../../domain/pr-body.ts';
import type { ForgePort, PublishPrSpec } from '../../ports/forge.port.ts';
import type { ProcessPort } from '@repo/host/ports/process.port';
import {
  ANDON_LABEL,
  ARG_BYTES_LIMIT,
  andonMarkerOf,
  andonSectionsOf,
  bodyArgs,
  createdRefOf,
  parseForgeJson,
  runForgeCli,
} from './cli.ts';
import { guardedForge } from './secret-guard.ts';

const GH = 'gh';
const PR_URL = /https:\/\/\S+\/pull\/(\d+)/;
const ISSUE_URL = /https:\/\/\S+\/issues\/(\d+)/;
const ISSUE_SCAN_LIMIT = '1000';
const BODY_LIMIT = Math.min(65_536, ARG_BYTES_LIMIT);

const refShape = { number: z.number().int().positive(), url: z.url() };
const openPrsSchema = z.array(
  z.object({
    ...refShape,
    isDraft: z.boolean(),
    title: z.string(),
    body: z.string().nullable(),
  }),
);
const issuesSchema = z.array(
  z.object({
    ...refShape,
    title: z.string(),
    body: z.string().nullable(),
  }),
);
const prStateSchema = z.object({
  state: z.enum(['OPEN', 'MERGED', 'CLOSED']),
});

const PR_STATUS = { OPEN: 'open', MERGED: 'merged', CLOSED: 'closed' } as const;

const createForge = (
  process: ProcessPort,
  { host }: { host?: string } = {},
): ForgePort => {
  const gh = (args: readonly string[], cwd: string): Promise<string> =>
    runForgeCli(process, GH, args, cwd);
  // `pr view <branch>` would also match a merged or closed PR, so only open ones are listed.
  const openPrOf = async ({ cwd, branch }: PublishPrSpec) => {
    const stdout = await gh(
      [
        ...['pr', 'list', '--head', branch, '--state', 'open'],
        ...['--json', 'number,url,isDraft,title,body', '--limit', '1'],
      ],
      cwd,
    );
    return parseForgeJson(openPrsSchema, stdout, 'gh pr list')[0];
  };
  return {
    publishPr: async (spec) => {
      const { cwd, branch, baseBranch, title, body, draft } = spec;
      const open = await openPrOf(spec);
      if (open === undefined) {
        const next = fitTitle(title);
        const composed = composeDescription({
          existing: null,
          sections: body,
          title: next,
          limit: BODY_LIMIT,
        });
        const stdout = await gh(
          [
            ...['pr', 'create', '--base', baseBranch, '--head', branch],
            ...['--title', next, ...bodyArgs('--body', composed.body)],
            ...(draft ? ['--draft'] : []),
          ],
          cwd,
        );
        return {
          ...createdRefOf(stdout, PR_URL, 'gh pr create'),
          warnings: composed.warnings,
        };
      }
      const next = titleFor({
        existing: open.title,
        wanted: fitTitle(title),
        recorded: recordedTitleOf(open.body),
        genbaTitle: WIP_TITLE,
      });
      const composed = composeDescription({
        existing: open.body ?? '',
        sections: body,
        title: next,
        limit: BODY_LIMIT,
      });
      const id = String(open.number);
      await gh(
        [
          ...['pr', 'edit', id, '--base', baseBranch],
          ...['--title', next, ...bodyArgs('--body', composed.body)],
        ],
        cwd,
      );
      if (open.isDraft !== draft) {
        await gh(['pr', 'ready', id, ...(draft ? ['--undo'] : [])], cwd);
      }
      return {
        url: open.url,
        number: open.number,
        warnings: composed.warnings,
      };
    },
    upsertAndonIssue: async ({ cwd, orderSlug, title, body }) => {
      const stdout = await gh(
        [
          ...['issue', 'list', '--label', ANDON_LABEL.name, '--state', 'open'],
          ...['--json', 'number,url,title,body', '--limit', ISSUE_SCAN_LIMIT],
        ],
        cwd,
      );
      const marker = andonMarkerOf(orderSlug);
      const existing = parseForgeJson(
        issuesSchema,
        stdout,
        'gh issue list',
      ).find((issue) => issue.body?.includes(marker));
      const sections = andonSectionsOf(orderSlug, body);
      if (existing !== undefined) {
        const next = titleFor({
          existing: existing.title,
          wanted: fitTitle(title),
          recorded: recordedTitleOf(existing.body),
        });
        const composed = composeDescription({
          existing: existing.body ?? '',
          sections,
          title: next,
          limit: BODY_LIMIT,
        });
        await gh(
          [
            ...['issue', 'edit', String(existing.number)],
            ...['--title', next, ...bodyArgs('--body', composed.body)],
          ],
          cwd,
        );
        return {
          url: existing.url,
          number: existing.number,
          warnings: composed.warnings,
        };
      }
      // Fails when the label exists; any other cause resurfaces from `issue create`.
      await process.run(
        GH,
        [
          ...['label', 'create', ANDON_LABEL.name],
          ...['--color', ANDON_LABEL.color],
          ...['--description', ANDON_LABEL.description],
        ],
        cwd,
      );
      const next = fitTitle(title);
      const composed = composeDescription({
        existing: null,
        sections,
        title: next,
        limit: BODY_LIMIT,
      });
      const created = await gh(
        [
          ...['issue', 'create', '--label', ANDON_LABEL.name],
          ...['--title', next, ...bodyArgs('--body', composed.body)],
        ],
        cwd,
      );
      return {
        ...createdRefOf(created, ISSUE_URL, 'gh issue create'),
        warnings: composed.warnings,
      };
    },
    getPrStatus: async (cwd, prNumber) => {
      const stdout = await gh(
        ['pr', 'view', String(prNumber), '--json', 'state'],
        cwd,
      );
      const { state } = parseForgeJson(prStateSchema, stdout, 'gh pr view');
      return PR_STATUS[state];
    },
    checkAuth: async (cwd) => {
      const args = ['auth', 'status', ...(host ? ['--hostname', host] : [])];
      return (await process.run(GH, args, cwd)).exitCode === 0;
    },
  };
};

export const createGhForge = (
  process: ProcessPort,
  options: { host?: string } = {},
): ForgePort => guardedForge(createForge(process, options));
