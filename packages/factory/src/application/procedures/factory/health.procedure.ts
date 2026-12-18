import { healthContract } from '@repo/contracts/factory.contract';
import { cliProcedure } from '../../core/procedure.ts';
import { withZodSchema } from '../../core/schema/zod.ts';

export const healthProcedure = cliProcedure({
  schema: withZodSchema(healthContract),
})({
  handler: (_input, ctx) => ({
    code: 200 as const,
    repoRoot: ctx.repoRoot,
    pid: process.pid,
    ...ctx.supervisor.status(),
  }),
});
