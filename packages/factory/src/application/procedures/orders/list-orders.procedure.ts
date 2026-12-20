import { listOrdersContract } from '@repo/contracts/orders.contract';
import { pageOf } from '#application/core/paginate.ts';
import { cliProcedure } from '#application/core/procedure.ts';
import { withZodSchema } from '#application/core/schema/zod.ts';
import { waitingOnOf } from '#domain/waiting-on.ts';

export const listOrdersProcedure = cliProcedure({
  schema: withZodSchema(listOrdersContract),
})({
  handler: ({ query }, ctx) => {
    const all = ctx.store.listOrders();
    const bySlug = new Map(all.map((order) => [order.slug, order]));
    const matching = all.filter(
      (order) =>
        (query.status === undefined || order.status === query.status) &&
        (query.planId === undefined || order.planId === query.planId),
    );
    const page = pageOf(matching, query);
    return {
      code: 200 as const,
      ...page,
      items: page.items.map((order) => ({
        ...order,
        waitingOn: waitingOnOf(order, (slug) => bySlug.get(slug)),
      })),
    };
  },
});
