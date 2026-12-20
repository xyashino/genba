import { listIncidentsContract } from '@repo/contracts/incidents.contract';
import { pageOf } from '#application/core/paginate.ts';
import { cliProcedure } from '#application/core/procedure.ts';
import { withZodSchema } from '#application/core/schema/zod.ts';

export const listIncidentsProcedure = cliProcedure({
  schema: withZodSchema(listIncidentsContract),
})({
  handler: ({ query }, ctx) => {
    const matching = ctx.store
      .listIncidents()
      .filter(
        (incident) =>
          (query.openOnly !== true || incident.resolvedAt === null) &&
          (query.triageOwner === undefined ||
            incident.triageOwner === query.triageOwner),
      );
    return { code: 200 as const, ...pageOf(matching, query) };
  },
});
