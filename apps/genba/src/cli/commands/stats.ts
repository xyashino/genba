import { statsContract } from '@repo/contracts/factory.contract';
import type { StatsBody } from '@repo/contracts/factory.contract';
import type { JobTokenUsage } from '@repo/contracts/jobs.contract';
import { EXIT } from '../../domain/exit-codes.ts';
import type { CliDeps } from '../context.ts';
import { requireDaemon } from '../daemon-link.ts';
import { table } from '../output.ts';

export type StatsOptions = {
  json: boolean;
  line?: string;
  since?: string;
};

const formatDuration = (durationMs: number): string => {
  if (durationMs < 1000) return `${durationMs}ms`;
  const totalSeconds = Math.round(durationMs / 1000);
  if (totalSeconds < 60) return `${totalSeconds}s`;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes < 60) return `${minutes}m${seconds > 0 ? `${seconds}s` : ''}`;
  const hours = Math.floor(minutes / 60);
  const remMinutes = minutes % 60;
  return `${hours}h${remMinutes > 0 ? `${remMinutes}m` : ''}`;
};

const formatUsd = (costUsd: number): string => `$${costUsd.toFixed(4)}`;

const formatTokens = (usage: JobTokenUsage): string => {
  const total =
    usage.inputTokens +
    usage.outputTokens +
    usage.cacheReadTokens +
    usage.cacheWriteTokens;
  if (total < 1000) return String(total);
  if (total < 1_000_000) return `${(total / 1000).toFixed(1)}k`;
  return `${(total / 1_000_000).toFixed(2)}M`;
};

const formatPassRate = (rate: number | null): string =>
  rate === null ? '-' : `${Math.round(rate * 100)}%`;

const buildStatsPath = (options: StatsOptions): string => {
  const params = new URLSearchParams();
  if (options.line !== undefined) params.set('line', options.line);
  if (options.since !== undefined) params.set('since', options.since);
  const query = params.toString();
  return query === '' ? '/stats' : `/stats?${query}`;
};

const formatStatsText = (stats: StatsBody): string => {
  const { totals, byLine, byRunnerModel, topOrders, filters } = stats;
  const activeFilters = [
    ...(filters.line !== null ? [`line=${filters.line}`] : []),
    ...(filters.since !== null ? [`since=${filters.since}`] : []),
  ];
  const header =
    activeFilters.length > 0 ? `stats (${activeFilters.join(', ')})` : 'stats';

  if (totals.orders === 0 && totals.jobs === 0) {
    return `${header}\nno matching orders or jobs`;
  }

  const missing: string[] = [];
  if (totals.missingCostJobs > 0) {
    missing.push(`${totals.missingCostJobs} missing cost`);
  }
  if (totals.missingUsageJobs > 0) {
    missing.push(`${totals.missingUsageJobs} missing usage`);
  }

  const statusParts = Object.entries(totals.ordersByStatus)
    .filter(([, count]) => count > 0)
    .map(([status, count]) => `${status}=${count}`);

  const lines = [
    header,
    `orders: ${totals.orders}${statusParts.length > 0 ? ` (${statusParts.join(', ')})` : ''}`,
    `jobs: ${totals.jobs} (passed=${totals.passedJobs}, failed=${totals.failedJobs}, env_error=${totals.envErrorJobs}, retries=${totals.retries})`,
    `duration: ${formatDuration(totals.durationMs)}  cost: ${formatUsd(totals.costUsd)}  tokens: ${formatTokens(totals.usage)}${missing.length > 0 ? `  (${missing.join(', ')})` : ''}`,
  ];

  if (byLine.length > 0) {
    lines.push(
      '',
      'by line',
      table(
        [
          'LINE',
          'ORDERS',
          'DELIV',
          'MERG',
          'BLCK',
          'PASS',
          'RETRY',
          'TIME',
          'COST',
          'TOKENS',
        ],
        byLine.map((row) => [
          row.line,
          String(row.orders),
          String(row.delivered),
          String(row.merged),
          String(row.blocked),
          formatPassRate(row.passRate),
          String(row.retries),
          formatDuration(row.durationMs),
          formatUsd(row.costUsd),
          formatTokens(row.usage),
        ]),
      ),
    );
  }

  if (byRunnerModel.length > 0) {
    lines.push(
      '',
      'by runner/model',
      table(
        ['RUNNER', 'MODEL', 'JOBS', 'FAIL', 'TIME', 'COST', 'TOKENS'],
        byRunnerModel.map((row) => [
          row.runner ?? '-',
          row.model ?? '-',
          String(row.jobs),
          String(row.failures),
          formatDuration(row.durationMs),
          formatUsd(row.costUsd),
          formatTokens(row.usage),
        ]),
      ),
    );
  }

  if (topOrders.length > 0) {
    lines.push(
      '',
      'top orders',
      table(
        ['ORDER', 'LINE', 'STATUS', 'JOBS', 'RETRY', 'TIME', 'COST', 'TOKENS'],
        topOrders.map((row) => [
          row.slug,
          row.line,
          row.status,
          String(row.jobs),
          String(row.retries),
          formatDuration(row.durationMs),
          formatUsd(row.costUsd),
          formatTokens(row.usage),
        ]),
      ),
    );
  }

  return lines.join('\n');
};

export const runStats = async (
  deps: CliDeps,
  options: StatsOptions,
): Promise<number> => {
  const { api } = await requireDaemon(deps);
  const reply = statsContract.out[200].parse(
    await api.request('GET', buildStatsPath(options)),
  );
  const payload: StatsBody = {
    filters: reply.filters,
    totals: reply.totals,
    byLine: reply.byLine,
    byRunnerModel: reply.byRunnerModel,
    topOrders: reply.topOrders,
  };
  deps.out(
    options.json ? JSON.stringify(payload, null, 2) : formatStatsText(payload),
  );
  return EXIT.ok;
};
