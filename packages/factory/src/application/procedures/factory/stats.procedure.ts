import { factoryStatsContract } from '@repo/contracts/factory.contract';
import { computeStats } from '../../../domain/stats.ts';
import { cliProcedure } from '../../core/procedure.ts';

export const statsProcedure = cliProcedure(factoryStatsContract)((
  _input,
  ctx,
) => {
  const orders = ctx.store.listOrders();
  const steps = orders.flatMap((order) => ctx.store.stepsOf(order.id));
  return {
    code: 200 as const,
    ...computeStats({ orders, steps, incidents: ctx.store.listIncidents() }),
  };
});
