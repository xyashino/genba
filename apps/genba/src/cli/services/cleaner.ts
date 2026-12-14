import { join } from 'node:path';
import type { PrOutcome } from '@repo/contracts/enums';
import type { ForgePort } from '@repo/cell/probes';
import { orderBranchOf } from '@repo/line/branch';
import { RUNS_DIR, runSummaryPathOf } from '@repo/line/cells';
import { parseRunSummary } from '@repo/line/memory';
import type { RunSummary } from '@repo/line/memory';
import { WORKTREES_DIR, toPosixPath } from '@repo/line/runtime-paths';
import type { CliDeps } from '../context.ts';
import { mapLimit } from './concurrency.ts';

const PR_STATUS_CONCURRENCY = 4;
const BRANCH_PREFIX_LENGTH = orderBranchOf('').length;
const REGENERABLE_SEGMENTS = new Set(['node_modules', '.turbo', 'dist']);
// Install, build and genba's own output: rebuilt on demand, so ignored copies are not work.
const REGENERABLE_ROOT_PATHS = new Set([
  '.agents',
  '.cell',
  '.cursor',
  '.husky/_',
  '.mcp.json',
  'AGENTS.md',
  'CLAUDE.md',
]);

export type RunRecord = {
  orderId: string;
  summary: RunSummary;
  status: PrOutcome | null;
};

const isRegenerable = (entry: string): boolean => {
  const path = toPosixPath(entry).replace(/\/$/, '');
  return (
    REGENERABLE_ROOT_PATHS.has(path) ||
    path.split('/').some((segment) => REGENERABLE_SEGMENTS.has(segment))
  );
};

const hasUncommittedWork = async (
  deps: CliDeps,
  worktree: string,
): Promise<boolean> => {
  if (!(await deps.fs.exists(worktree))) return false;
  // Without its own .git, git status would report the enclosing repo.
  if (!(await deps.fs.exists(join(worktree, '.git')))) return true;
  const status = await deps.process.run(
    'git',
    ['status', '--porcelain', '--ignored'],
    worktree,
  );
  if (status.exitCode !== 0) return true;
  return status.stdout
    .split('\n')
    .filter((line) => line !== '')
    .some((line) =>
      line.startsWith('!! ') ? !isRegenerable(line.slice(3)) : true,
    );
};

// A fresh branch is an ancestor of base too; only its own commit entries in the reflog tell it apart from one that landed.
const hasOwnCommits = async (
  deps: CliDeps,
  root: string,
  branch: string,
): Promise<boolean> => {
  const reflog = await deps.process.run(
    'git',
    ['reflog', 'show', '--format=%gs', branch],
    root,
  );
  return (
    reflog.exitCode === 0 &&
    reflog.stdout.split('\n').some((subject) => subject.startsWith('commit'))
  );
};

const tipCommittedAt = async (
  deps: CliDeps,
  root: string,
  branch: string,
): Promise<number | null> => {
  const tip = await deps.process.run(
    'git',
    ['log', '-1', '--format=%ct', branch],
    root,
  );
  const seconds = Number(tip.stdout.trim());
  return tip.exitCode === 0 &&
    tip.stdout.trim() !== '' &&
    Number.isFinite(seconds)
    ? seconds
    : null;
};

const isFinishedPrBranch = async (
  deps: CliDeps,
  root: string,
  slug: string,
  runs: readonly RunRecord[],
): Promise<boolean> => {
  const branch = orderBranchOf(slug);
  const finished = runs.filter(
    (run) =>
      run.summary.slug === slug &&
      (run.status === 'merged' || run.status === 'closed'),
  );
  if (finished.length === 0) return false;
  const recordedAt = Math.max(
    ...finished.map((run) => Date.parse(run.summary.recordedAt)),
  );
  // Commit times have whole-second precision, so the tip's second must end before recordedAt.
  const tipAt = await tipCommittedAt(deps, root, branch);
  if (tipAt === null || !((tipAt + 1) * 1000 <= recordedAt)) return false;
  if (!(await hasOwnCommits(deps, root, branch))) return false;
  return !(await hasUncommittedWork(deps, worktreeOf(root, slug)));
};

const isMergedIntoBase = async (
  deps: CliDeps,
  root: string,
  base: string,
  slug: string,
): Promise<boolean> => {
  const branch = orderBranchOf(slug);
  const ancestor = await deps.process.run(
    'git',
    ['merge-base', '--is-ancestor', branch, base],
    root,
  );
  if (ancestor.exitCode !== 0) return false;
  if (!(await hasOwnCommits(deps, root, branch))) return false;
  return !(await hasUncommittedWork(deps, worktreeOf(root, slug)));
};

export const worktreeOf = (root: string, slug: string): string =>
  join(root, WORKTREES_DIR, slug);

export const loadRuns = async (
  deps: CliDeps,
  root: string,
  forge: ForgePort,
): Promise<RunRecord[]> => {
  const runsRoot = join(root, RUNS_DIR);
  if (!(await deps.fs.exists(runsRoot))) return [];
  const orderIds = (await deps.fs.list(runsRoot)).sort();
  const parsed = await Promise.all(
    orderIds.map(async (orderId) => {
      const summaryPath = join(root, runSummaryPathOf(orderId));
      if (!(await deps.fs.exists(summaryPath))) return null;
      const summary = parseRunSummary(await deps.fs.readText(summaryPath));
      return summary === null ? null : { orderId, summary };
    }),
  );
  const valid = parsed.filter((entry) => entry !== null);
  return mapLimit(
    valid,
    PR_STATUS_CONCURRENCY,
    async ({ orderId, summary }) => {
      const status =
        summary.prNumber === undefined
          ? null
          : await forge.getPrStatus(root, summary.prNumber);
      return { orderId, summary, status };
    },
  );
};

export const branchSlugsOf = async (
  deps: CliDeps,
  root: string,
): Promise<string[]> => {
  const result = await deps.process.run(
    'git',
    [
      'for-each-ref',
      '--format=%(refname:strip=2)',
      `refs/heads/${orderBranchOf('')}`,
    ],
    root,
  );
  return result.stdout
    .split('\n')
    .filter((branch) => branch.length > 0)
    .map((branch) => branch.slice(BRANCH_PREFIX_LENGTH));
};

export const isRemovable = async (
  deps: CliDeps,
  root: string,
  base: string,
  slug: string,
  runs: readonly RunRecord[],
): Promise<boolean> => {
  if (runs.some((run) => run.summary.slug === slug && run.status === 'open')) {
    return false;
  }
  if (await isFinishedPrBranch(deps, root, slug, runs)) return true;
  return isMergedIntoBase(deps, root, base, slug);
};

export const removeOrder = async (
  deps: CliDeps,
  root: string,
  slug: string,
): Promise<void> => {
  const worktree = worktreeOf(root, slug);
  if (await deps.fs.exists(worktree)) {
    await deps.git.worktreeRemove(root, worktree);
  }
  await deps.git.deleteBranch(root, orderBranchOf(slug));
};
