import { join } from 'node:path';
import type { JobOutcome } from '@repo/contracts/jobs.contract';
import type {
  JobAssignment,
  JobTokenUsage,
} from '@repo/contracts/jobs.contract';
import { orderBranchOf } from '@repo/line/branch';
import { orderRunsDirOf } from '@repo/line/cells';
import { redactSecrets } from '@repo/line/secrets';
import type { DiffStat } from '../ports/git.port.ts';
import type { CellDeps } from './context.ts';
import { loadManifest } from './context.ts';
import { agentRunsOf, stationRowsOf } from './station-deliver.ts';

export type LocalRunStatus = 'delivered' | 'blocked' | 'failed';

export type LocalStation = {
  stationId: string;
  attempts: number;
  outcome: string;
  runner: string | null;
  model: string | null;
  durationMs: number | null;
  costUsd: number | null;
  usage: JobTokenUsage | null;
};

export type LocalMetrics = {
  slug: string;
  orderTitle: string;
  line: string;
  baseSha: string;
  headSha: string;
  branch: string;
  status: LocalRunStatus;
  durationMs: number;
  diff: DiffStat;
  stations: LocalStation[];
};

type LocalRunDeps = Pick<CellDeps, 'git' | 'fs' | 'repoRoot' | 'baseRef'>;

type LocalRunInput = {
  assignment: JobAssignment;
  outcome: JobOutcome;
  now: number;
};

const statusOf = (outcome: JobOutcome): LocalRunStatus => {
  switch (outcome.kind) {
    case 'passed':
      return 'delivered';
    case 'escalated':
      return 'blocked';
    case 'failed':
    case 'blocked':
    case 'env_error':
    case 'resolved':
      return 'failed';
  }
};

const stationsOf = (assignment: JobAssignment): LocalStation[] => {
  const runs = agentRunsOf({ assignment });
  return stationRowsOf({ assignment }).map(
    ({ stationId, status, attemptsUsed }) => {
      const last = runs.filter((run) => run.stationId === stationId).at(-1);
      return {
        stationId,
        attempts: attemptsUsed,
        outcome: status,
        runner: last?.runner ?? null,
        model: last?.model ?? null,
        durationMs: last?.durationMs ?? null,
        costUsd: last?.costUsd ?? null,
        usage: last?.usage ?? null,
      };
    },
  );
};

/** Writes diff.patch and metrics.json for the order branch, which survives delivery. */
export const writeLocalRun = async (
  deps: LocalRunDeps,
  { assignment, outcome, now }: LocalRunInput,
): Promise<void> => {
  const { order, job } = assignment;
  const branch = orderBranchOf(order.slug);
  const headSha = await deps.git.branchHead(deps.repoRoot, branch);
  if (headSha === null) throw new Error(`branch ${branch} is missing`);
  const baseBranch =
    deps.baseRef ?? (await loadManifest(deps.fs, deps.repoRoot)).git.baseBranch;
  const baseSha = await deps.git.mergeBaseOf(
    deps.repoRoot,
    branch,
    await deps.git.baseRef(deps.repoRoot, baseBranch),
  );
  const metrics: LocalMetrics = {
    slug: order.slug,
    orderTitle: order.title,
    line: order.line,
    baseSha,
    headSha,
    branch,
    status: statusOf(outcome),
    durationMs: Math.max(now - Date.parse(order.startedAt ?? job.startedAt), 0),
    diff: await deps.git.statBetween(deps.repoRoot, baseSha, headSha),
    stations: stationsOf(assignment),
  };
  const dir = join(deps.repoRoot, orderRunsDirOf(order.id));
  const patch = await deps.git.patchBetween(deps.repoRoot, baseSha, headSha);
  await deps.fs.writeText(join(dir, 'diff.patch'), redactSecrets(patch), 0o600);
  await deps.fs.writeText(
    join(dir, 'metrics.json'),
    redactSecrets(`${JSON.stringify(metrics, null, 2)}\n`),
    0o600,
  );
};
