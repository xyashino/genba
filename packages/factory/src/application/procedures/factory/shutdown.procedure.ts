import { shutdownContract } from '@repo/contracts/factory.contract';
import { SHUTDOWN_REPLY_MS } from '#config.ts';
import { cliProcedure } from '#application/core/procedure.ts';
import { withZodSchema } from '#application/core/schema/zod.ts';

export const shutdownProcedure = cliProcedure({
  schema: withZodSchema(shutdownContract),
})({
  handler: async (_input, ctx) => {
    await ctx.supervisor.stopAll();
    setTimeout(ctx.shutdown, SHUTDOWN_REPLY_MS);
    return { code: 200 as const };
  },
});
