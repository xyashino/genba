import { syncPrsContract } from '@repo/contracts/orders.contract';
import type { OrderStatus } from '@repo/contracts/enums';
import type { CliDeps } from '../context.ts';
import { manifestOf, repoRootOf } from '../context.ts';
import { requireDaemon } from '../daemon-link.ts';
import { allOrders } from './orders.ts';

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
  const open: string[] = [];
  const updates: { slug: string; outcome: 'merged' | 'closed' }[] = [];
  for (const order of await allOrders(api)) {
    if (order.status !== 'delivered' || order.prNumber === null) continue;
    const outcome = await forge.getPrStatus(root, order.prNumber);
    if (outcome === 'open') {
      open.push(order.slug);
    } else {
      updates.push({ slug: order.slug, outcome });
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
  return 0;
};
