import { scaleCellsContract } from '@repo/contracts/factory.contract';
import { cliProcedure } from '#application/core/procedure.ts';
import { withZodSchema } from '#application/core/schema/zod.ts';

export const scaleCellsProcedure = cliProcedure({
  schema: withZodSchema(scaleCellsContract),
})({
  handler: async ({ body }, ctx) => {
    await ctx.supervisor.scale(body.count);
    return { code: 200 as const, ...ctx.supervisor.status() };
  },
});
