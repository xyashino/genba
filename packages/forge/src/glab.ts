import { z } from 'zod';
import type { ProcessPort } from '@repo/host/ports/process.port';
import {
  TITLE_LIMIT,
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

const GLAB = 'glab';
const MR_URL = /https?:\/\/\S+\/-\/merge_requests\/(\d+)/;
// Newer GitLab versions print issues as work items.
const ISSUE_URL = /https?:\/\/\S+\/-\/(?:issues|work_items)\/(\d+)/;
const ISSUES_PER_PAGE = 100;
const BODY_LIMIT = Math.min(1_000_000, ARG_BYTES_LIMIT);
// GitLab shows a draft as a `Draft:` title prefix; the client compares and writes titles without it.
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
const mrInfoSchema = z.object({
  web_url: z.url(),
  state: z.enum(['opened', 'locked', 'merged', 'closed']),
  source_branch: z.string(),
  target_branch: z.string(),
  sha: z.string(),
  has_conflicts: z.boolean(),
  detailed_merge_status: z.string().nullish(),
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
} as const satisfies Record<string, PrOutcome>;

const UNKNOWN_MERGE_STATUSES = new Set([
  'checking',
  'unchecked',
  'cannot_be_merged_recheck',
]);

const mrMergeableOf = (
  hasConflicts: boolean,
  detailedStatus: string | null | undefined,
): PrMergeable => {
  if (hasConflicts || detailedStatus === 'conflict') return 'conflicting';
  if (detailedStatus && UNKNOWN_MERGE_STATUSES.has(detailedStatus)) {
    return 'unknown';
  }
  return 'mergeable';
};

const bareTitle = (title: string): string => title.replace(DRAFT_PREFIX, '');

// A skipped job never ran, so it is not a check.
const checkOf = ({
  name,
  status,
}: z.infer<typeof jobsSchema>[number]): PrCheck | null => {
  if (status === 'skipped') return null;
  const outcome: CheckOutcome =
    status === 'success'
      ? 'passing'
      : status === 'failed' || status === 'canceled'
        ? 'failing'
        : 'pending';
  return { name, outcome };
};

export const createGlabClient = (
  process: ProcessPort,
  { host, redact, markers: markerConfig }: AdapterOptions = {},
): RemoteForgeClient => {
  const markers = resolveMarkers(markerConfig);
  const glab = (args: readonly string[], cwd: string): Promise<string> =>
    runForgeCli(process, GLAB, args, cwd, redact);
  const openMrOf = async ({ cwd, branch }: PublishPrSpec) => {
    const stdout = await glab(
      ['mr', 'list', '--source-branch', branch, '--output', 'json'],
      cwd,
    );
    return parseForgeJson(openMrsSchema, stdout, 'glab mr list')[0];
  };
  const issueOf = async (cwd: string, marker: string) => {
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
  const ensureLabel = async (cwd: string, label: IssueLabel): Promise<void> => {
    await process.run(
      GLAB,
      [
        ...['label', 'create', '--name', label.name],
        ...['--color', `#${label.color}`],
        ...(label.description ? ['--description', label.description] : []),
      ],
      cwd,
    );
  };
  const updateMrLabels = async (
    cwd: string,
    id: string,
    labels: readonly IssueLabel[],
    removeLabels: readonly string[],
  ): Promise<string[]> => {
    if (labels.length === 0 && removeLabels.length === 0) return [];
    for (const label of labels) {
      await ensureLabel(cwd, label);
    }
    try {
      await glab(
        [
          ...['mr', 'update', id],
          ...labels.flatMap((label) => ['--label', label.name]),
          ...removeLabels.flatMap((name) => ['--unlabel', name]),
          ...['--yes'],
        ],
        cwd,
      );
      return [];
    } catch (error) {
      if (!(error instanceof ForgeError)) throw error;
      return [`labels not updated: ${error.message}`];
    }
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
      const open = await openMrOf(spec);
      const wanted = fitTitle(title, draft ? DRAFT_LIMIT : TITLE_LIMIT);
      if (open === undefined) {
        const composed = composeBody({
          existing: null,
          body,
          title: wanted,
          limit: BODY_LIMIT,
          markers,
        });
        const stdout = await glab(
          [
            ...['mr', 'create', '--source-branch', branch],
            ...['--target-branch', baseBranch],
            ...['--title', wanted, ...bodyArgs('--description', composed.body)],
            ...['--yes'],
            ...(draft ? ['--draft'] : []),
          ],
          cwd,
        );
        const created = createdRefOf(stdout, MR_URL, 'glab mr create');
        const labelWarnings = await updateMrLabels(
          cwd,
          String(created.number),
          labels,
          [],
        );
        return {
          ...created,
          warnings: [...composed.warnings, ...labelWarnings],
        };
      }
      const next = preserveTitle
        ? {
            title: bareTitle(open.title),
            record: recordedTitleOf(open.description, markers),
          }
        : titleFor({
            existing: open.title,
            wanted,
            recorded: recordedTitleOf(open.description, markers),
            wipTitle,
            bare: bareTitle,
          });
      const composed = composeBody({
        existing: open.description ?? '',
        body,
        title: next.record,
        limit: BODY_LIMIT,
        markers,
      });
      const draftArgs =
        open.draft === draft ? [] : [draft ? '--draft' : '--ready'];
      // GitLab reads the draft state from the title, so a title without the prefix would mark the MR ready.
      const shown = draft
        ? `${DRAFT_TITLE}${fitTitle(next.title, DRAFT_LIMIT)}`
        : next.title;
      const titleArgs =
        preserveTitle && open.draft === draft ? [] : ['--title', shown];
      await glab(
        [
          ...['mr', 'update', String(open.iid), '--target-branch', baseBranch],
          ...titleArgs,
          ...bodyArgs('--description', composed.body),
          ...['--yes'],
          ...draftArgs,
        ],
        cwd,
      );
      const labelWarnings = await updateMrLabels(
        cwd,
        String(open.iid),
        labels,
        removeLabels,
      );
      return {
        url: open.web_url,
        number: open.iid,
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
      const marker = markers.issueMarkerOf(key);
      const existing = await issueOf(cwd, marker);
      const managed = `${body}\n\n${marker}`.trim();
      if (existing !== undefined) {
        const next = titleFor({
          existing: existing.title,
          wanted: fitTitle(title),
          recorded: recordedTitleOf(existing.description, markers),
        });
        const composed = composeBody({
          existing: existing.description ?? '',
          body: managed,
          title: next.record,
          limit: BODY_LIMIT,
          markers,
        });
        const warnings = await issueUpdateWarnings(composed.warnings, () =>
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
      for (const label of labels) {
        // Fails when the label exists; any other cause resurfaces from `issue create`.
        await process.run(
          GLAB,
          [
            ...['label', 'create', '--name', label.name],
            ...['--color', `#${label.color}`],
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
      const created = await glab(
        [
          ...['issue', 'create'],
          ...labels.flatMap((label) => ['--label', label.name]),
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
    getPrInfo: async (cwd, prNumber): Promise<PrInfo> => {
      const stdout = await glab(
        ['mr', 'view', String(prNumber), '--output', 'json'],
        cwd,
      );
      const data = parseForgeJson(mrInfoSchema, stdout, 'glab mr view');
      return {
        number: prNumber,
        url: data.web_url,
        state: MR_STATUS[data.state],
        headBranch: data.source_branch,
        baseBranch: data.target_branch,
        headSha: data.sha,
        mergeable: mrMergeableOf(
          data.has_conflicts,
          data.detailed_merge_status,
        ),
      };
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
