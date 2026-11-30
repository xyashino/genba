import { factoryStatsContract } from '@repo/contracts/factory.contract';
import type { z } from 'zod';
import type { CliDeps } from '../context.ts';
import { requireDaemon } from '../daemon-link.ts';
import { table } from '../output.ts';

const COUNT_KEYS: readonly (keyof Stats['orders'])[] = [
  'total',
  'queued',
  'running',
  'blocked',
  'delivered',
  'merged',
  'closed',
  'cancelled',
];

export type StatsOptions = { json: boolean };

type Stats = z.infer<(typeof factoryStatsContract.out)[200]>;

const percent = (rate: number | null): string =>
  rate === null ? 'n/a' : `${(rate * 100).toFixed(1)}%`;

const rowsOf = (stats: Stats): string[][] => [
  ...COUNT_KEYS.map((key) => [key, String(stats.orders[key])]),
  ['first-pass yield', percent(stats.firstPassYield)],
  ['autonomous rate', percent(stats.autonomousRate)],
  ['merge rate', percent(stats.mergeRate)],
];

export const runStats = async (
  deps: CliDeps,
  { json }: StatsOptions,
): Promise<number> => {
  const { api } = await requireDaemon(deps);
  const stats = factoryStatsContract.out[200].parse(
    await api.request('GET', '/factory/stats'),
  );
  deps.out(
    json
      ? JSON.stringify(stats, null, 2)
      : table(['METRIC', 'VALUE'], rowsOf(stats)),
  );
  return 0;
};
