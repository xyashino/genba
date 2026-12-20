import { statsContract } from '@repo/contracts/factory.contract';
import { computeStats, parseSince } from '../../../domain/stats.ts';
import { nowOf } from '../../core/context.ts';
import { BadRequest } from '../../core/error-handling.ts';
import { cliProcedure } from '../../core/procedure.ts';
import { withZodSchema } from '../../core/schema/zod.ts';

export const statsProcedure = cliProcedure({
  schema: withZodSchema(statsContract),
})({
  handler: ({ query }, ctx) => {
    const sinceIso =
      query.since === undefined
        ? null
        : parseSince(query.since, new Date(nowOf(ctx)));
    if (query.since !== undefined && sinceIso === null) {
      throw new BadRequest(
        `invalid since value "${query.since}": expected <n>m|h|d|w or ISO date`,
      );
    }
    const stats = computeStats({
      orders: ctx.store.listOrders(),
      jobs: ctx.store.listJobs(),
      incidents: ctx.store.listIncidents(),
      steps: ctx.store.listSteps(),
      line: query.line,
      since: query.since,
      sinceIso,
    });
    return { code: 200 as const, ...stats };
  },
});
