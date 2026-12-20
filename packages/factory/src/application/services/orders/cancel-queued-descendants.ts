import type { StoredOrder } from '#application/ports/store.port.ts';
import type { FactoryContext } from '#application/core/context.ts';
import { applyDecision } from './apply-decision.ts';

const descendantsOf = (
  orders: readonly StoredOrder[],
  slug: string,
): StoredOrder[] =>
  orders
    .filter((order) => order.parentSlug === slug)
    .flatMap((child) => [child, ...descendantsOf(orders, child.slug)]);

/** Call inside a transaction: a queued child can never start once its parent is gone. */
export const cancelQueuedDescendants = (
  context: FactoryContext,
  order: StoredOrder,
): void => {
  for (const descendant of descendantsOf(
    context.store.listOrders(),
    order.slug,
  )) {
    if (descendant.status !== 'queued') continue;
    applyDecision(context, descendant, { steps: [], orderStatus: 'cancelled' });
  }
};
