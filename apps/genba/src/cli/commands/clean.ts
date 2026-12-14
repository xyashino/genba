import { join, sep } from 'node:path';
import { orderBranchOf } from '@repo/line/branch';
import { orderRunsDirOf } from '@repo/line/cells';
import { EXIT } from '../../domain/exit-codes.ts';
import type { CliDeps } from '../context.ts';
import { manifestOf, repoRootOf } from '../context.ts';
import {
  branchSlugsOf,
  isRemovable,
  loadRuns,
  removeOrder,
  worktreeOf,
} from '../services/cleaner.ts';
import { mapLimit } from '../services/concurrency.ts';

const CLEAN_CONCURRENCY = 4;

type CleanOptions = {
  dryRun: boolean;
  json: boolean;
};

type CleanReport = {
  dryRun: boolean;
  runs: string[];
  orders: string[];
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
  const slugs = (await branchSlugsOf(deps, root)).filter((slug) => {
    const worktree = worktreeOf(root, slug);
    return deps.cwd !== worktree && !deps.cwd.startsWith(`${worktree}${sep}`);
  });
  const checked = await mapLimit(slugs, CLEAN_CONCURRENCY, async (slug) =>
    (await isRemovable(deps, root, base, slug, runs)) ? slug : null,
  );
  const orders = checked.filter((slug): slug is string => slug !== null);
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
  return EXIT.ok;
};
