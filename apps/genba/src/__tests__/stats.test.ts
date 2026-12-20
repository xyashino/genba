import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiUnreachableError } from '@repo/cell/ports/loopback-api.port';
import type { StatsBody } from '@repo/contracts/factory.contract';
import { createNodeFs } from '@repo/host/fs/node-fs';
import { runStats } from '../cli/commands/stats.ts';
import type { CliDeps } from '../cli/context.ts';
import { EXIT } from '../domain/exit-codes.ts';

const daemon = vi.hoisted(() => ({
  paths: [] as string[],
  error: null as Error | null,
  payload: null as StatsBody | null,
}));

vi.mock('../cli/daemon-link.ts', () => ({
  requireDaemon: async () => {
    if (daemon.error !== null) throw daemon.error;
    return {
      api: {
        request: async (_method: string, path: string) => {
          daemon.paths.push(path);
          return { code: 200, ...daemon.payload };
        },
      },
      health: {
        code: 200,
        repoRoot: '',
        pid: 1,
        desired: 0,
        crashLoop: false,
        cells: [],
      },
    };
  },
}));

const EMPTY_STATS: StatsBody = {
  filters: { line: null, since: null, sinceIso: null },
  totals: {
    orders: 0,
    ordersByStatus: {
      queued: 0,
      running: 0,
      blocked: 0,
      delivered: 0,
      merged: 0,
      closed: 0,
      cancelled: 0,
    },
    jobs: 0,
    passedJobs: 0,
    failedJobs: 0,
    envErrorJobs: 0,
    retries: 0,
    flakyChecks: 0,
    durationMs: 0,
    costUsd: 0,
    usage: {
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    },
    missingCostJobs: 0,
    missingUsageJobs: 0,
  },
  byLine: [],
  byRunnerModel: [],
  topOrders: [],
};

const POPULATED_STATS: StatsBody = {
  filters: {
    line: 'fast',
    since: '7d',
    sinceIso: '2026-12-13T12:00:00.000Z',
  },
  totals: {
    orders: 2,
    ordersByStatus: {
      queued: 0,
      running: 0,
      blocked: 1,
      delivered: 1,
      merged: 0,
      closed: 0,
      cancelled: 0,
    },
    jobs: 3,
    passedJobs: 1,
    failedJobs: 1,
    envErrorJobs: 1,
    retries: 1,
    flakyChecks: 0,
    durationMs: 75000,
    costUsd: 1.25,
    usage: {
      inputTokens: 1200,
      outputTokens: 400,
      cacheReadTokens: 300,
      cacheWriteTokens: 100,
    },
    missingCostJobs: 1,
    missingUsageJobs: 1,
  },
  byLine: [
    {
      line: 'fast',
      orders: 2,
      delivered: 1,
      merged: 0,
      closed: 0,
      blocked: 1,
      jobs: 3,
      passedJobs: 1,
      failedJobs: 1,
      envErrorJobs: 1,
      passRate: 1 / 3,
      retries: 1,
      flakyChecks: 0,
      durationMs: 75000,
      costUsd: 1.25,
      usage: {
        inputTokens: 1200,
        outputTokens: 400,
        cacheReadTokens: 300,
        cacheWriteTokens: 100,
      },
      missingCostJobs: 1,
      missingUsageJobs: 1,
    },
  ],
  byRunnerModel: [
    {
      runner: 'claude',
      model: 'sonnet',
      jobs: 3,
      failures: 2,
      envErrorJobs: 1,
      durationMs: 75000,
      costUsd: 1.25,
      usage: {
        inputTokens: 1200,
        outputTokens: 400,
        cacheReadTokens: 300,
        cacheWriteTokens: 100,
      },
      missingCostJobs: 1,
      missingUsageJobs: 1,
    },
  ],
  topOrders: [
    {
      slug: 'add-stats',
      title: 'Add stats',
      line: 'fast',
      status: 'delivered',
      jobs: 3,
      retries: 1,
      durationMs: 75000,
      costUsd: 1.25,
      usage: {
        inputTokens: 1200,
        outputTokens: 400,
        cacheReadTokens: 300,
        cacheWriteTokens: 100,
      },
    },
  ],
};

const depsOf = (outputs: string[]): CliDeps => ({
  cwd: '/tmp',
  port: 7072,
  selfCommand: [],
  buildCommit: null,
  sourceDir: null,
  binaryPath: 'genba',
  fs: createNodeFs(),
  readTextIfPresent: () => undefined,
  git: {} as CliDeps['git'],
  process: {} as CliDeps['process'],
  catalog: {} as CliDeps['catalog'],
  forgeOf: () => {
    throw new Error('stats must not touch forge');
  },
  out: (text) => outputs.push(text),
  err: () => {},
});

afterEach(() => {
  daemon.paths = [];
  daemon.error = null;
  daemon.payload = null;
});

describe('genba stats', () => {
  it('renders an empty state message when no orders or jobs match', async () => {
    daemon.payload = EMPTY_STATS;
    const out: string[] = [];

    const code = await runStats(depsOf(out), { json: false });

    expect(code).toBe(EXIT.ok);
    expect(daemon.paths).toEqual(['/stats']);
    expect(out.join('\n')).toContain('no matching orders or jobs');
  });

  it('passes encoded filters and emits json without code field', async () => {
    daemon.payload = POPULATED_STATS;
    const out: string[] = [];

    const code = await runStats(depsOf(out), {
      json: true,
      line: 'fast',
      since: '7d',
    });

    expect(code).toBe(EXIT.ok);
    expect(daemon.paths).toEqual(['/stats?line=fast&since=7d']);
    const parsed = JSON.parse(out.join('\n')) as Record<string, unknown>;
    expect(parsed).not.toHaveProperty('code');
    expect(parsed).toEqual(POPULATED_STATS);
  });

  it('renders compact summary and breakdown tables in text mode', async () => {
    daemon.payload = POPULATED_STATS;
    const out: string[] = [];

    const code = await runStats(depsOf(out), {
      json: false,
      line: 'fast',
      since: '7d',
    });

    expect(code).toBe(EXIT.ok);
    const text = out.join('\n');
    expect(text).toContain('stats (line=fast, since=7d)');
    expect(text).toContain('orders: 2');
    expect(text).toContain(
      'jobs: 3 (passed=1, failed=1, env_error=1, retries=1)',
    );
    expect(text).toContain('1 missing cost, 1 missing usage');
    expect(text).toContain('by line');
    expect(text).toContain('by runner/model');
    expect(text).toContain('top orders');
    expect(text).toContain('add-stats');
    expect(text).toContain('$1.2500');
  });

  it('fails without starting daemon when daemon is unreachable', async () => {
    daemon.error = new ApiUnreachableError('daemon not running');

    await expect(runStats(depsOf([]), { json: false })).rejects.toBeInstanceOf(
      ApiUnreachableError,
    );
  });
});
