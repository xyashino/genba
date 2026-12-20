import { syncPrsContract } from '@repo/contracts/orders.contract';
import type { z } from 'zod';
import type { FactoryContext } from '#application/core/context.ts';
import { nowOf } from '#application/core/context.ts';
import { cliProcedure } from '#application/core/procedure.ts';
import { withZodSchema } from '#application/core/schema/zod.ts';

type SyncInput = z.output<typeof syncPrsContract.in.body>;
type SyncOutput = Omit<z.output<(typeof syncPrsContract.out)[200]>, 'code'>;

const syncPrs = (
  context: FactoryContext,
  { updates }: SyncInput,
): SyncOutput => {
  const at = nowOf(context);
  const updated: SyncOutput['updated'] = [];
  const skipped: string[] = [];
  context.store.transaction(() => {
    for (const { slug, outcome } of updates) {
      const order = context.store.findOrder(slug);
      if (order === undefined || order.status !== 'delivered') {
        skipped.push(slug);
        continue;
      }
      context.store.updateOrder(order.id, {
        status: outcome,
        prOutcome: outcome,
        mergedAt: outcome === 'merged' ? at : null,
        updatedAt: at,
      });
      updated.push({ slug, status: outcome });
    }
  });
  for (const { slug, status } of updated) {
    context.publish({ type: 'order', at, order: slug, status });
  }
  return { updated, skipped };
};

export const syncPrsProcedure = cliProcedure({
  schema: withZodSchema(syncPrsContract),
})({
  handler: ({ body }, ctx) => ({ code: 200 as const, ...syncPrs(ctx, body) }),
});
