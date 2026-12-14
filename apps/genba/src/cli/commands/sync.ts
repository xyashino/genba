import { syncPrsContract } from '@repo/contracts/orders.contract';
import type { OrderStatus } from '@repo/contracts/enums';
import { EXIT } from '../../domain/exit-codes.ts';
import type { CliDeps } from '../context.ts';
import { manifestOf, repoRootOf } from '../context.ts';
import { requireDaemon } from '../daemon-link.ts';
import { mapLimit } from '../services/concurrency.ts';
import { allOrders } from '../services/factory-queries.ts';

const PR_STATUS_CONCURRENCY = 4;

export type SyncOptions = { json: boolean };

export type SyncReport = {
  updated: { slug: string; status: OrderStatus }[];
  open: string[];
  skipped: string[];
};

const emitReport = (deps: CliDeps, report: SyncReport, json: boolean): void => {
  if (json) {
    deps.out(JSON.stringify(report, null, 2));
    return;
  }
  const countOf = (status: OrderStatus): number =>
    report.updated.filter((item) => item.status === status).length;
  const lines = [
    `synced: ${countOf('merged')} merged, ${countOf('closed')} closed, ${report.open.length} open`,
    ...report.updated.map(({ slug, status }) => `${slug}: ${status}`),
    ...(report.skipped.length > 0
      ? [`skipped, no longer delivered: ${report.skipped.join(', ')}`]
      : []),
  ];
  deps.out(lines.join('\n'));
};

export const runSync = async (
  deps: CliDeps,
  options: SyncOptions,
): Promise<number> => {
  const { api } = await requireDaemon(deps);
  const root = await repoRootOf(deps);
  const forge = deps.forgeOf(await manifestOf(deps, root));
  const delivered = (await allOrders(api)).filter(
    (order): order is typeof order & { prNumber: number } =>
      order.status === 'delivered' && order.prNumber !== null,
  );
  const outcomes = await mapLimit(
    delivered,
    PR_STATUS_CONCURRENCY,
    async (order) => ({
      slug: order.slug,
      outcome: await forge.getPrStatus(root, order.prNumber),
    }),
  );
  const open: string[] = [];
  const updates: { slug: string; outcome: 'merged' | 'closed' }[] = [];
  for (const { slug, outcome } of outcomes) {
    if (outcome === 'open') {
      open.push(slug);
    } else {
      updates.push({ slug, outcome });
    }
  }
  const result = syncPrsContract.out[200].parse(
    await api.request('POST', '/orders/sync-prs', { updates }),
  );
  emitReport(
    deps,
    { updated: result.updated, open, skipped: result.skipped },
    options.json,
  );
  return EXIT.ok;
};
