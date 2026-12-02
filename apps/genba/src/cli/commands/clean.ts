import { join, sep } from 'node:path';
import type { PrOutcome } from '@repo/contracts/enums';
import type { ForgePort } from '@repo/cell/probes';
import { orderBranchOf } from '@repo/line/branch';
import { RUNS_DIR, orderRunsDirOf, runSummaryPathOf } from '@repo/line/cells';
import { WORKTREES_DIR, toPosixPath } from '@repo/line/runtime-paths';
import { parseRunSummary } from '@repo/line/memory';
import type { RunSummary } from '@repo/line/memory';
import type { CliDeps } from '../context.ts';
import { manifestOf, repoRootOf } from '../context.ts';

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

type CleanOptions = {
  dryRun: boolean;
  json: boolean;
};

type CleanReport = {
  dryRun: boolean;
  runs: string[];
  orders: string[];
};

type RunRecord = {
  orderId: string;
  summary: RunSummary;
  status: PrOutcome | null;
};

const loadRuns = async (
  deps: CliDeps,
  root: string,
  forge: ForgePort,
): Promise<RunRecord[]> => {
  const runsRoot = join(root, RUNS_DIR);
  if (!(await deps.fs.exists(runsRoot))) return [];
  const records: RunRecord[] = [];
  for (const orderId of (await deps.fs.list(runsRoot)).sort()) {
    const summaryPath = join(root, runSummaryPathOf(orderId));
    if (!(await deps.fs.exists(summaryPath))) continue;
    const summary = parseRunSummary(await deps.fs.readText(summaryPath));
    if (summary === null) continue;
    const status =
      summary.prNumber === undefined
        ? null
        : await forge.getPrStatus(root, summary.prNumber);
    records.push({ orderId, summary, status });
  }
  return records;
};

const worktreeOf = (root: string, slug: string): string =>
  join(root, WORKTREES_DIR, slug);

const branchSlugsOf = async (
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

const isRemovable = async (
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

const removeOrder = async (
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

const emitReport = (
  deps: CliDeps,
  report: CleanReport,
  json: boolean,
): void => {
  if (json) {
    deps.out(JSON.stringify(report, null, 2));
    return;
  }
  const verb = report.dryRun ? 'would remove' : 'removed';
  const lines = [
    ...report.runs.map((orderId) => `${verb} run ${orderId}`),
    ...report.orders.map(
      (slug) => `${verb} order ${slug} (worktree and ${orderBranchOf(slug)})`,
    ),
  ];
  deps.out(lines.length === 0 ? 'nothing to clean' : lines.join('\n'));
};

export const runClean = async (
  deps: CliDeps,
  { dryRun, json }: CleanOptions,
): Promise<number> => {
  const root = await repoRootOf(deps);
  const manifest = await manifestOf(deps, root);
  const runs = await loadRuns(deps, root, deps.forgeOf(manifest));
  const base = await deps.git.baseRef(root, manifest.git.baseBranch);
  const slugs = await branchSlugsOf(deps, root);

  const orders: string[] = [];
  for (const slug of slugs) {
    const worktree = worktreeOf(root, slug);
    const standsInside =
      deps.cwd === worktree || deps.cwd.startsWith(`${worktree}${sep}`);
    if (standsInside) continue;
    if (await isRemovable(deps, root, base, slug, runs)) orders.push(slug);
  }
  const runsToRemove = runs
    .filter((run) => run.status === 'closed')
    .map((run) => run.orderId);

  if (!dryRun) {
    for (const slug of orders) {
      await removeOrder(deps, root, slug);
    }
    // Run summaries are the PR evidence: drop them last so a retry still sees it.
    for (const orderId of runsToRemove) {
      await deps.fs.removeDir(join(root, orderRunsDirOf(orderId)));
    }
  }

  emitReport(deps, { dryRun, runs: runsToRemove, orders }, json);
  return 0;
};
