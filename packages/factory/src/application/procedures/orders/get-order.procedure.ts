import { getOrderContract } from '@repo/contracts/jobs.contract';
import { NotFound } from '#application/core/error-handling.ts';
import { cliProcedure } from '#application/core/procedure.ts';
import { withZodSchema } from '#application/core/schema/zod.ts';
import { waitingOnOf } from '#domain/waiting-on.ts';

export const getOrderProcedure = cliProcedure({
  schema: withZodSchema(getOrderContract),
})({
  handler: ({ params }, ctx) => {
    const order = ctx.store.findOrder(params.id);
    if (order === undefined) throw new NotFound(`order ${params.id} missing`);
    return {
      code: 200 as const,
      order,
      waitingOn: waitingOnOf(order, (slug) => ctx.store.findOrder(slug)),
      steps: ctx.store.stepsOf(order.id),
      jobs: ctx.store.jobsOf(order.id),
    };
  },
});
