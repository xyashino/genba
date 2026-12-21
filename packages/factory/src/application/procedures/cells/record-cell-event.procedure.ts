import {
  recordCellEventContract,
  type CellEventBody,
} from '@repo/contracts/factory.contract';
import { nowOf } from '#application/core/context.ts';
import { cellProcedure } from '#application/core/procedure.ts';
import { withZodSchema } from '#application/core/schema/zod.ts';

const detailOf = (body: CellEventBody): string => {
  const parts: string[] = [body.kind];
  if (body.turn !== undefined) parts.push(`turn=${body.turn}`);
  if (body.detail !== undefined && body.detail.length > 0) {
    parts.push(body.detail);
  }
  return parts.join(' ');
};

export const recordCellEventProcedure = cellProcedure({
  schema: withZodSchema(recordCellEventContract),
})({
  handler: ({ body }, ctx) => {
    ctx.publish({
      type: 'agent',
      at: nowOf(ctx),
      ...(body.orderId !== undefined ? { order: body.orderId } : {}),
      ...(body.stationId !== undefined ? { station: body.stationId } : {}),
      status: body.state ?? body.kind,
      detail: detailOf(body),
    });
    return { code: 200 as const };
  },
});
