import { trackRunnerContract } from '@repo/contracts/factory.contract';
import { cellProcedure } from '#application/core/procedure.ts';
import { withZodSchema } from '#application/core/schema/zod.ts';

export const trackRunnerProcedure = cellProcedure({
  schema: withZodSchema(trackRunnerContract),
})({
  handler: ({ body }, ctx) => {
    ctx.supervisor.setRunner(ctx.principal.cellId, body.runner);
    return { code: 200 as const };
  },
});
