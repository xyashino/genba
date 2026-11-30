import { z } from 'zod';
import type { PrCheck } from '../../domain/ci.ts';
import {
  TITLE_LIMIT,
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
  andonBodyOf,
  andonMarkerOf,
  andonUpdateWarnings,
  bodyArgs,
  createdRefOf,
  parseForgeJson,
  runForgeCli,
} from './cli.ts';
import { guardedForge } from './secret-guard.ts';

const GLAB = 'glab';
const MR_URL = /https?:\/\/\S+\/-\/merge_requests\/(\d+)/;
// Newer GitLab versions print issues as work items.
const ISSUE_URL = /https?:\/\/\S+\/-\/(?:issues|work_items)\/(\d+)/;
const ISSUES_PER_PAGE = 100;
const BODY_LIMIT = Math.min(1_000_000, ARG_BYTES_LIMIT);
// GitLab shows a draft as a `Draft:` title prefix; genba compares and writes titles without it.
const DRAFT_PREFIX = /^draft:\s*/i;
const DRAFT_TITLE = 'Draft: ';
// The prefix counts against GitLab's title limit.
const DRAFT_LIMIT = TITLE_LIMIT - DRAFT_TITLE.length;

const refShape = { iid: z.number().int().positive(), web_url: z.url() };
const openMrsSchema = z.array(
  z.object({
    ...refShape,
    draft: z.boolean(),
    title: z.string(),
    description: z.string().nullable(),
  }),
);
const issuesSchema = z.array(
  z.object({
    ...refShape,
    title: z.string(),
    description: z.string().nullable(),
  }),
);
const mrStateSchema = z.object({
  state: z.enum(['opened', 'locked', 'merged', 'closed']),
});
const mrPipelineSchema = z.object({
  head_pipeline: z.object({ id: z.number().int().positive() }).nullish(),
});
const jobsSchema = z.array(
  z.object({
    name: z.string(),
    status: z.string(),
    retried: z.boolean().nullish(),
  }),
);

// `locked` is GitLab's short-lived state while a merge is running.
const MR_STATUS = {
  opened: 'open',
  locked: 'open',
  merged: 'merged',
  closed: 'closed',
} as const;

const bareTitle = (title: string): string => title.replace(DRAFT_PREFIX, '');

// A skipped job never ran, so it is not a check.
const checkOf = ({
  name,
  status,
}: z.infer<typeof jobsSchema>[number]): PrCheck | null => {
  if (status === 'skipped') return null;
  if (status === 'success') return { name, outcome: 'passing' };
  if (status === 'failed' || status === 'canceled') {
    return { name, outcome: 'failing' };
  }
  return { name, outcome: 'pending' };
};

const createForge = (
  process: ProcessPort,
  { host }: { host?: string } = {},
): ForgePort => {
  const glab = (args: readonly string[], cwd: string): Promise<string> =>
    runForgeCli(process, GLAB, args, cwd);
  const openMrOf = async ({ cwd, branch }: PublishPrSpec) => {
    const stdout = await glab(
      ['mr', 'list', '--source-branch', branch, '--output', 'json'],
      cwd,
    );
    return parseForgeJson(openMrsSchema, stdout, 'glab mr list')[0];
  };
  const andonIssueOf = async (cwd: string, marker: string) => {
    for (let page = 1; ; page += 1) {
      const stdout = await glab(
        [
          ...['issue', 'list'],
          ...['--output', 'json', '--page', String(page)],
          ...['--per-page', String(ISSUES_PER_PAGE)],
        ],
        cwd,
      );
      const issues = parseForgeJson(issuesSchema, stdout, 'glab issue list');
      const found = issues.find((issue) => issue.description?.includes(marker));
      if (found !== undefined || issues.length < ISSUES_PER_PAGE) return found;
    }
  };
  const pipelineJobsOf = async (cwd: string, pipelineId: number) => {
    const jobs: z.infer<typeof jobsSchema> = [];
    for (let page = 1; ; page += 1) {
      const stdout = await glab(
        [
          'api',
          `projects/:id/pipelines/${pipelineId}/jobs?per_page=${ISSUES_PER_PAGE}&page=${page}`,
        ],
        cwd,
      );
      const batch = parseForgeJson(jobsSchema, stdout, 'glab api');
      jobs.push(...batch);
      if (batch.length < ISSUES_PER_PAGE) return jobs;
    }
  };
  return {
    publishPr: async (spec) => {
      const { cwd, branch, baseBranch, title, body, draft } = spec;
      const open = await openMrOf(spec);
      const wanted = fitTitle(title, draft ? DRAFT_LIMIT : TITLE_LIMIT);
      if (open === undefined) {
        const next = wanted;
        const composed = composeDescription({
          existing: null,
          body,
          title: next,
          limit: BODY_LIMIT,
        });
        const stdout = await glab(
          [
            ...['mr', 'create', '--source-branch', branch],
            ...['--target-branch', baseBranch],
            ...['--title', next, ...bodyArgs('--description', composed.body)],
            ...['--yes'],
            ...(draft ? ['--draft'] : []),
          ],
          cwd,
        );
        return {
          ...createdRefOf(stdout, MR_URL, 'glab mr create'),
          warnings: composed.warnings,
        };
      }
      const next = titleFor({
        existing: open.title,
        wanted,
        recorded: recordedTitleOf(open.description),
        genbaTitle: WIP_TITLE,
        bare: bareTitle,
      });
      const composed = composeDescription({
        existing: open.description ?? '',
        body,
        title: next.record,
        limit: BODY_LIMIT,
      });
      const draftArgs =
        open.draft === draft ? [] : [draft ? '--draft' : '--ready'];
      // GitLab reads the draft state from the title, so a title without the prefix would mark the MR ready.
      const shown = draft
        ? `${DRAFT_TITLE}${fitTitle(next.title, DRAFT_LIMIT)}`
        : next.title;
      await glab(
        [
          ...['mr', 'update', String(open.iid), '--target-branch', baseBranch],
          ...['--title', shown],
          ...bodyArgs('--description', composed.body),
          ...['--yes'],
          ...draftArgs,
        ],
        cwd,
      );
      return {
        url: open.web_url,
        number: open.iid,
        warnings: composed.warnings,
      };
    },
    upsertAndonIssue: async ({ cwd, orderSlug, title, body }) => {
      const existing = await andonIssueOf(cwd, andonMarkerOf(orderSlug));
      const sections = andonBodyOf(orderSlug, body);
      if (existing !== undefined) {
        const next = titleFor({
          existing: existing.title,
          wanted: fitTitle(title),
          recorded: recordedTitleOf(existing.description),
        });
        const composed = composeDescription({
          existing: existing.description ?? '',
          body: sections,
          title: next.record,
          limit: BODY_LIMIT,
        });
        const warnings = await andonUpdateWarnings(composed.warnings, () =>
          glab(
            [
              ...['issue', 'update', String(existing.iid)],
              ...['--title', next.title],
              ...bodyArgs('--description', composed.body),
            ],
            cwd,
          ),
        );
        return { url: existing.web_url, number: existing.iid, warnings };
      }
      // Fails when the label exists; any other cause resurfaces from `issue create`.
      await process.run(
        GLAB,
        [
          ...['label', 'create', '--name', ANDON_LABEL.name],
          ...['--color', `#${ANDON_LABEL.color}`],
          ...['--description', ANDON_LABEL.description],
        ],
        cwd,
      );
      const next = fitTitle(title);
      const composed = composeDescription({
        existing: null,
        body: sections,
        title: next,
        limit: BODY_LIMIT,
      });
      const created = await glab(
        [
          ...['issue', 'create', '--label', ANDON_LABEL.name],
          ...['--title', next, ...bodyArgs('--description', composed.body)],
          ...['--yes'],
        ],
        cwd,
      );
      return {
        ...createdRefOf(created, ISSUE_URL, 'glab issue create'),
        warnings: composed.warnings,
      };
    },
    getPrStatus: async (cwd, prNumber) => {
      const stdout = await glab(
        ['mr', 'view', String(prNumber), '--output', 'json'],
        cwd,
      );
      const { state } = parseForgeJson(mrStateSchema, stdout, 'glab mr view');
      return MR_STATUS[state];
    },
    getPrChecks: async (cwd, prNumber) => {
      const stdout = await glab(
        ['mr', 'view', String(prNumber), '--output', 'json'],
        cwd,
      );
      const { head_pipeline: pipeline } = parseForgeJson(
        mrPipelineSchema,
        stdout,
        'glab mr view',
      );
      if (!pipeline) return [];
      const jobs = await pipelineJobsOf(cwd, pipeline.id);
      // A retried job keeps its failed attempt in the list; the newest attempt decides.
      return jobs
        .filter((job) => job.retried !== true)
        .flatMap((job) => {
          const check = checkOf(job);
          return check === null ? [] : [check];
        });
    },
    checkAuth: async (cwd) => {
      const args = ['auth', 'status', ...(host ? ['--hostname', host] : [])];
      return (await process.run(GLAB, args, cwd)).exitCode === 0;
    },
  };
};

export const createGlabForge = (
  process: ProcessPort,
  options: { host?: string } = {},
): ForgePort => guardedForge(createForge(process, options));
