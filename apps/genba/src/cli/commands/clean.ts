import { join, sep } from 'node:path';
import type { OrderBranch } from '@repo/line/branch';
import { orderRunsDirOf } from '@repo/line/cells';
import { EXIT } from '../../domain/exit-codes.ts';
import type { CliDeps } from '../context.ts';
import { manifestOf, repoRootOf } from '../context.ts';
import {
  isRemovable,
  loadRuns,
  orderBranchesOf,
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
  orders: OrderBranch[];
};

const emitReport = (
  deps: CliDeps,
  report: CleanReport,
  json: boolean,
): void => {
  if (json) {
    deps.out(
      JSON.stringify(
        {
          dryRun: report.dryRun,
          runs: report.runs,
          orders: report.orders.map((entry) => entry.slug),
        },
        null,
        2,
      ),
    );
    return;
  }
  const verb = report.dryRun ? 'would remove' : 'removed';
  const lines = [
    ...report.runs.map((orderId) => `${verb} run ${orderId}`),
    ...report.orders.map(
      (entry) => `${verb} order ${entry.slug} (worktree and ${entry.branch})`,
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
  const branches = (await orderBranchesOf(deps, root)).filter((entry) => {
    const worktree = worktreeOf(root, entry.slug);
    return deps.cwd !== worktree && !deps.cwd.startsWith(`${worktree}${sep}`);
  });
  const checked = await mapLimit(branches, CLEAN_CONCURRENCY, async (entry) =>
    (await isRemovable(deps, root, base, entry, runs)) ? entry : null,
  );
  const orders = checked.filter(
    (entry): entry is OrderBranch => entry !== null,
  );
  const runsToRemove = runs
    .filter((run) => run.status === 'closed')
    .map((run) => run.orderId);

  if (!dryRun) {
    for (const entry of orders) {
      await removeOrder(deps, root, entry);
    }
    // Run summaries are the PR evidence: drop them last so a retry still sees it.
    for (const orderId of runsToRemove) {
      await deps.fs.removeDir(join(root, orderRunsDirOf(orderId)));
    }
  }

  emitReport(deps, { dryRun, runs: runsToRemove, orders }, json);
  return EXIT.ok;
};
