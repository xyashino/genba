import { z } from 'zod';
import type { ProcessPort } from '@repo/host/ports/process.port';
import {
  composeBody,
  fitTitle,
  recordedTitleOf,
  resolveMarkers,
  titleFor,
} from './body.ts';
import {
  ARG_BYTES_LIMIT,
  bodyArgs,
  createdRefOf,
  issueUpdateWarnings,
  parseForgeJson,
  runForgeCli,
} from './cli.ts';
import type { AdapterOptions } from './cli.ts';
import type {
  CheckOutcome,
  IssueLabel,
  PrCheck,
  PrInfo,
  PrMergeable,
  PrOutcome,
  PublishPrSpec,
  RemoteForgeClient,
  UpsertIssueSpec,
} from './types.ts';
import { ForgeError } from './types.ts';

const GH = 'gh';
const PR_URL = /https:\/\/\S+\/pull\/(\d+)/;
const ISSUE_URL = /https:\/\/\S+\/issues\/(\d+)/;
const ISSUE_SCAN_LIMIT = '1000';
const BODY_LIMIT = Math.min(65_536, ARG_BYTES_LIMIT);
const PASSING_CONCLUSIONS = ['SUCCESS', 'NEUTRAL', 'SKIPPED'];
const PENDING_STATES = ['PENDING', 'EXPECTED'];
const PR_STATUS = { OPEN: 'open', MERGED: 'merged', CLOSED: 'closed' } as const;
const PR_MERGEABLE = {
  MERGEABLE: 'mergeable',
  CONFLICTING: 'conflicting',
  UNKNOWN: 'unknown',
} as const satisfies Record<string, PrMergeable>;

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
const prInfoSchema = z.object({
  state: z.enum(['OPEN', 'MERGED', 'CLOSED']),
  headRefName: z.string(),
  baseRefName: z.string(),
  headRefOid: z.string(),
  mergeable: z.enum(['MERGEABLE', 'CONFLICTING', 'UNKNOWN']),
  url: z.url(),
});
const rollupSchema = z.object({
  statusCheckRollup: z.array(
    z.discriminatedUnion('__typename', [
      z.object({
        __typename: z.literal('CheckRun'),
        name: z.string(),
        status: z.string(),
        conclusion: z.string(),
      }),
      z.object({
        __typename: z.literal('StatusContext'),
        context: z.string(),
        state: z.string(),
      }),
    ]),
  ),
});

type RollupItem = z.infer<typeof rollupSchema>['statusCheckRollup'][number];

// Omitting the field keeps the forge's current body.
const bodyField = (body: string | null): Record<string, string> =>
  body === null ? {} : { body };

const outcomeOf = (item: RollupItem): CheckOutcome => {
  if (item.__typename === 'CheckRun') {
    if (item.status !== 'COMPLETED') return 'pending';
    return PASSING_CONCLUSIONS.includes(item.conclusion)
      ? 'passing'
      : 'failing';
  }
  if (PENDING_STATES.includes(item.state)) return 'pending';
  return item.state === 'SUCCESS' ? 'passing' : 'failing';
};

const checkOf = (item: RollupItem): PrCheck => ({
  name: item.__typename === 'CheckRun' ? item.name : item.context,
  outcome: outcomeOf(item),
});

export const createGhClient = (
  process: ProcessPort,
  { host, redact, markers: markerConfig }: AdapterOptions = {},
): RemoteForgeClient => {
  const markers = resolveMarkers(markerConfig);
  const gh = (args: readonly string[], cwd: string): Promise<string> =>
    runForgeCli(process, GH, args, cwd, redact);
  // `gh pr edit` and `gh issue edit` of older releases query Projects (classic) and fail.
  const patch = (
    cwd: string,
    resource: string,
    fields: Record<string, string>,
  ): Promise<string> =>
    gh(
      [
        ...['api', `repos/{owner}/{repo}/${resource}`, '--method', 'PATCH'],
        ...(host ? ['--hostname', host] : []),
        ...Object.entries(fields).flatMap(([key, value]) => [
          '--raw-field',
          `${key}=${value}`,
        ]),
      ],
      cwd,
    );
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
  const ensureLabel = async (cwd: string, label: IssueLabel): Promise<void> => {
    await process.run(
      GH,
      [
        ...['label', 'create', label.name, '--color', label.color],
        ...(label.description ? ['--description', label.description] : []),
      ],
      cwd,
    );
  };
  const applyPrLabels = async (
    cwd: string,
    id: string,
    labels: readonly IssueLabel[],
  ): Promise<string[]> => {
    if (labels.length === 0) return [];
    for (const label of labels) {
      await ensureLabel(cwd, label);
    }
    try {
      await gh(
        [
          ...[
            'api',
            `repos/{owner}/{repo}/issues/${id}/labels`,
            '--method',
            'POST',
          ],
          ...(host ? ['--hostname', host] : []),
          ...labels.flatMap((label) => ['-f', `labels[]=${label.name}`]),
        ],
        cwd,
      );
      return [];
    } catch (error) {
      if (!(error instanceof ForgeError)) throw error;
      return [`labels not applied: ${error.message}`];
    }
  };
  const removePrLabels = async (
    cwd: string,
    id: string,
    removeLabels: readonly string[],
  ): Promise<string[]> => {
    const warnings: string[] = [];
    for (const name of removeLabels) {
      try {
        await gh(
          [
            ...[
              'api',
              `repos/{owner}/{repo}/issues/${id}/labels/${encodeURIComponent(name)}`,
              '--method',
              'DELETE',
            ],
            ...(host ? ['--hostname', host] : []),
          ],
          cwd,
        );
      } catch (error) {
        if (!(error instanceof ForgeError)) throw error;
        if (!/\b404\b/.test(error.message)) {
          warnings.push(`label "${name}" not removed: ${error.message}`);
        }
      }
    }
    return warnings;
  };
  return {
    publishPr: async (spec) => {
      const {
        cwd,
        branch,
        baseBranch,
        title,
        body,
        draft,
        wipTitle,
        preserveTitle = false,
        labels = [],
        removeLabels = [],
      } = spec;
      const open = await openPrOf(spec);
      if (open === undefined) {
        const next = fitTitle(title);
        const composed = composeBody({
          existing: null,
          body,
          title: next,
          limit: BODY_LIMIT,
          markers,
        });
        const stdout = await gh(
          [
            ...['pr', 'create', '--base', baseBranch, '--head', branch],
            ...['--title', next, ...bodyArgs('--body', composed.body)],
            ...(draft ? ['--draft'] : []),
          ],
          cwd,
        );
        const created = createdRefOf(stdout, PR_URL, 'gh pr create');
        const labelWarnings = await applyPrLabels(
          cwd,
          String(created.number),
          labels,
        );
        return {
          ...created,
          warnings: [...composed.warnings, ...labelWarnings],
        };
      }
      const next = preserveTitle
        ? { title: open.title, record: recordedTitleOf(open.body, markers) }
        : titleFor({
            existing: open.title,
            wanted: fitTitle(title),
            recorded: recordedTitleOf(open.body, markers),
            wipTitle,
          });
      const composed = composeBody({
        existing: open.body ?? '',
        body,
        title: next.record,
        limit: BODY_LIMIT,
        markers,
      });
      const id = String(open.number);
      await patch(cwd, `pulls/${id}`, {
        base: baseBranch,
        ...(preserveTitle ? {} : { title: next.title }),
        ...bodyField(composed.body),
      });
      if (open.isDraft !== draft) {
        await gh(['pr', 'ready', id, ...(draft ? ['--undo'] : [])], cwd);
      }
      const labelWarnings = [
        ...(await applyPrLabels(cwd, id, labels)),
        ...(await removePrLabels(cwd, id, removeLabels)),
      ];
      return {
        url: open.url,
        number: open.number,
        warnings: [...composed.warnings, ...labelWarnings],
      };
    },
    upsertIssue: async ({
      cwd,
      key,
      title,
      body,
      labels = [],
    }: UpsertIssueSpec) => {
      const stdout = await gh(
        [
          ...['issue', 'list', '--state', 'open'],
          ...['--json', 'number,url,title,body', '--limit', ISSUE_SCAN_LIMIT],
        ],
        cwd,
      );
      const marker = markers.issueMarkerOf(key);
      const existing = parseForgeJson(
        issuesSchema,
        stdout,
        'gh issue list',
      ).find((issue) => issue.body?.includes(marker));
      const managed = `${body}\n\n${marker}`.trim();
      if (existing !== undefined) {
        const next = titleFor({
          existing: existing.title,
          wanted: fitTitle(title),
          recorded: recordedTitleOf(existing.body, markers),
        });
        const composed = composeBody({
          existing: existing.body ?? '',
          body: managed,
          title: next.record,
          limit: BODY_LIMIT,
          markers,
        });
        const warnings = await issueUpdateWarnings(composed.warnings, () =>
          patch(cwd, `issues/${existing.number}`, {
            title: next.title,
            ...bodyField(composed.body),
          }),
        );
        return { url: existing.url, number: existing.number, warnings };
      }
      for (const label of labels) {
        // Fails when the label exists; any other cause resurfaces from `issue create`.
        await process.run(
          GH,
          [
            ...['label', 'create', label.name, '--color', label.color],
            ...(label.description ? ['--description', label.description] : []),
          ],
          cwd,
        );
      }
      const next = fitTitle(title);
      const composed = composeBody({
        existing: null,
        body: managed,
        title: next,
        limit: BODY_LIMIT,
        markers,
      });
      const created = await gh(
        [
          ...['issue', 'create'],
          ...labels.flatMap((label) => ['--label', label.name]),
          ...['--title', next, ...bodyArgs('--body', composed.body)],
        ],
        cwd,
      );
      return {
        ...createdRefOf(created, ISSUE_URL, 'gh issue create'),
        warnings: composed.warnings,
      };
    },
    getPrStatus: async (cwd, prNumber): Promise<PrOutcome> => {
      const stdout = await gh(
        ['pr', 'view', String(prNumber), '--json', 'state'],
        cwd,
      );
      const { state } = parseForgeJson(prStateSchema, stdout, 'gh pr view');
      return PR_STATUS[state];
    },
    getPrInfo: async (cwd, prNumber): Promise<PrInfo> => {
      const stdout = await gh(
        [
          'pr',
          'view',
          String(prNumber),
          '--json',
          'state,headRefName,baseRefName,headRefOid,mergeable,url',
        ],
        cwd,
      );
      const data = parseForgeJson(prInfoSchema, stdout, 'gh pr view');
      return {
        number: prNumber,
        url: data.url,
        state: PR_STATUS[data.state],
        headBranch: data.headRefName,
        baseBranch: data.baseRefName,
        headSha: data.headRefOid,
        mergeable: PR_MERGEABLE[data.mergeable],
      };
    },
    getPrChecks: async (cwd, prNumber) => {
      const stdout = await gh(
        ['pr', 'view', String(prNumber), '--json', 'statusCheckRollup'],
        cwd,
      );
      return parseForgeJson(
        rollupSchema,
        stdout,
        'gh pr view',
      ).statusCheckRollup.map(checkOf);
    },
    checkAuth: async (cwd) => {
      const args = ['auth', 'status', ...(host ? ['--hostname', host] : [])];
      return (await process.run(GH, args, cwd)).exitCode === 0;
    },
  };
};
