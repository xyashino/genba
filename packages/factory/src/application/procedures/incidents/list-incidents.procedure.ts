import { listIncidentsContract } from '@repo/contracts/incidents.contract';
import { pageOf } from '../../core/paginate.ts';
import { cliProcedure } from '../../core/procedure.ts';
import { withZodSchema } from '../../core/schema/zod.ts';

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
