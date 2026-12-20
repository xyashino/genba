import type { Incident } from '@repo/contracts/incidents.contract';
import type { Job } from '@repo/contracts/jobs.contract';
import type { WorkOrder } from '@repo/contracts/orders.contract';
import { describe, expect, it } from 'vitest';
import { computeStats, parseSince } from '../stats.ts';

const NOW = new Date('2026-12-20T12:00:00.000Z');

const orderOf = (
  overrides: Partial<WorkOrder> & { id: string },
): WorkOrder => ({
  slug: overrides.id,
  title: `Order ${overrides.id}`,
  body: 'body',
  line: 'standard',
  type: 'feat',
  priority: 'medium',
  status: 'delivered',
  parentSlug: null,
  planId: null,
  prUrl: null,
  prNumber: null,
  prOutcome: null,
  createdAt: '2026-12-19T10:00:00.000Z',
  updatedAt: '2026-12-19T12:00:00.000Z',
  startedAt: '2026-12-19T10:05:00.000Z',
  deliveredAt: '2026-12-19T12:00:00.000Z',
  mergedAt: null,
  ...overrides,
});

const jobOf = (
  overrides: Partial<Job> & { id: string; orderId: string },
): Job => ({
  stepId: `${overrides.orderId}-step-1`,
  cellId: 'cell-1',
  stationId: 'build',
  attempt: 1,
  status: 'completed',
  runner: 'claude',
  model: 'sonnet',
  tier: 'strong',
  durationMs: 1000,
  session: null,
  costUsd: 0.1,
  usage: {
    inputTokens: 100,
    outputTokens: 50,
    cacheReadTokens: 10,
    cacheWriteTokens: 5,
  },
  startedAt: '2026-12-19T10:05:00.000Z',
  finishedAt: '2026-12-19T10:05:01.000Z',
  ...overrides,
});

const incidentOf = (
  overrides: Partial<Incident> & { id: string; orderId: string },
): Incident => ({
  stepId: `${overrides.orderId}-step-1`,
  reason: 'env_error',
  triageOwner: 'mechanic',
  summary: 'env failed',
  diagnosis: null,
  issueUrl: null,
  draftPrUrl: null,
  resolution: null,
  createdAt: '2026-12-19T10:05:01.000Z',
  resolvedAt: null,
  ...overrides,
});

describe('parseSince', () => {
  it('parses relative durations in minutes, hours, days, and weeks', () => {
    expect(parseSince('30m', NOW)).toBe('2026-12-20T11:30:00.000Z');
    expect(parseSince('2h', NOW)).toBe('2026-12-20T10:00:00.000Z');
    expect(parseSince('7d', NOW)).toBe('2026-12-13T12:00:00.000Z');
    expect(parseSince('1w', NOW)).toBe('2026-12-13T12:00:00.000Z');
  });

  it('parses ISO dates and datetimes', () => {
    expect(parseSince('2026-12-01', NOW)).toBe('2026-12-01T00:00:00.000Z');
    expect(parseSince('2026-12-19T08:30:00Z', NOW)).toBe(
      '2026-12-19T08:30:00.000Z',
    );
  });

  it('rejects invalid or zero since values', () => {
    for (const invalid of ['', '0d', 'yesterday', '10y', '2026-13-45', 'abc']) {
      expect(parseSince(invalid, NOW)).toBeNull();
    }
  });
});

describe('computeStats', () => {
  it('returns zeroed totals and empty breakdowns when there is no data', () => {
    const result = computeStats({ orders: [], jobs: [], incidents: [] });

    expect(result.totals).toEqual({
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
    });
    expect(result.byLine).toEqual([]);
    expect(result.byRunnerModel).toEqual([]);
    expect(result.topOrders).toEqual([]);
  });

  it('aggregates mixed nulls, retries, and env_error incidents accurately', () => {
    const orders = [
      orderOf({ id: 'o1', line: 'fast', status: 'delivered' }),
      orderOf({ id: 'o2', line: 'standard', status: 'blocked' }),
    ];
    const jobs = [
      jobOf({
        id: 'j1',
        orderId: 'o1',
        status: 'failed',
        attempt: 1,
        runner: 'claude',
        model: 'sonnet',
        durationMs: 2000,
        costUsd: 0.25,
        usage: {
          inputTokens: 200,
          outputTokens: 100,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
        },
      }),
      jobOf({
        id: 'j2',
        orderId: 'o1',
        status: 'completed',
        attempt: 2,
        runner: 'claude',
        model: 'sonnet',
        durationMs: 3000,
        costUsd: null,
        usage: null,
      }),
      jobOf({
        id: 'j3',
        orderId: 'o2',
        status: 'failed',
        attempt: 1,
        runner: 'codex',
        model: 'o3',
        durationMs: null,
        costUsd: 0.5,
        usage: {
          inputTokens: 50,
          outputTokens: 25,
          cacheReadTokens: 5,
          cacheWriteTokens: 2,
        },
        finishedAt: '2026-12-19T11:00:00.000Z',
      }),
    ];
    const incidents = [
      incidentOf({
        id: 'i1',
        orderId: 'o2',
        stepId: 'o2-step-1',
        reason: 'env_error',
        createdAt: '2026-12-19T11:00:00.000Z',
      }),
    ];

    const result = computeStats({ orders, jobs, incidents });

    expect(result.totals).toEqual({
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
      durationMs: 5000,
      costUsd: 0.75,
      usage: {
        inputTokens: 250,
        outputTokens: 125,
        cacheReadTokens: 5,
        cacheWriteTokens: 2,
      },
      missingCostJobs: 1,
      missingUsageJobs: 1,
    });

    expect(result.byLine).toHaveLength(2);
    expect(result.byLine[0]?.line).toBe('standard');
    expect(result.byLine[0]?.envErrorJobs).toBe(1);
    expect(result.byLine[0]?.passRate).toBe(0);
    expect(result.byLine[1]?.line).toBe('fast');
    expect(result.byLine[1]?.passRate).toBe(0.5);

    expect(result.byRunnerModel).toEqual([
      {
        runner: 'codex',
        model: 'o3',
        jobs: 1,
        failures: 1,
        envErrorJobs: 1,
        durationMs: 0,
        costUsd: 0.5,
        usage: {
          inputTokens: 50,
          outputTokens: 25,
          cacheReadTokens: 5,
          cacheWriteTokens: 2,
        },
        missingCostJobs: 0,
        missingUsageJobs: 0,
      },
      {
        runner: 'claude',
        model: 'sonnet',
        jobs: 2,
        failures: 1,
        envErrorJobs: 0,
        durationMs: 5000,
        costUsd: 0.25,
        usage: {
          inputTokens: 200,
          outputTokens: 100,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
        },
        missingCostJobs: 1,
        missingUsageJobs: 1,
      },
    ]);
  });

  it('filters totals and breakdowns by line and since cutoff', () => {
    const orders = [
      orderOf({
        id: 'old-order',
        line: 'fast',
        createdAt: '2026-12-01T00:00:00.000Z',
      }),
      orderOf({
        id: 'reused-order',
        line: 'fast',
        createdAt: '2026-12-01T00:00:00.000Z',
      }),
      orderOf({
        id: 'other-line',
        line: 'standard',
        createdAt: '2026-12-19T10:00:00.000Z',
      }),
    ];
    const jobs = [
      jobOf({
        id: 'j-old',
        orderId: 'old-order',
        startedAt: '2026-12-01T01:00:00.000Z',
        costUsd: 10,
      }),
      jobOf({
        id: 'j-recent',
        orderId: 'reused-order',
        startedAt: '2026-12-19T10:00:00.000Z',
        costUsd: 1.5,
      }),
      jobOf({
        id: 'j-other',
        orderId: 'other-line',
        startedAt: '2026-12-19T10:00:00.000Z',
        costUsd: 2.5,
      }),
    ];

    const result = computeStats({
      orders,
      jobs,
      incidents: [],
      line: 'fast',
      since: '2d',
      sinceIso: '2026-12-18T12:00:00.000Z',
    });

    expect(result.filters).toEqual({
      line: 'fast',
      since: '2d',
      sinceIso: '2026-12-18T12:00:00.000Z',
    });
    expect(result.totals.orders).toBe(1);
    expect(result.totals.jobs).toBe(1);
    expect(result.totals.costUsd).toBe(1.5);
    expect(result.byLine.map((row) => row.line)).toEqual(['fast']);
    expect(result.topOrders.map((row) => row.slug)).toEqual(['reused-order']);
  });

  it('caps topOrders to the 10 highest-cost orders', () => {
    const orders = Array.from({ length: 12 }, (_, index) =>
      orderOf({ id: `o-${index + 1}` }),
    );
    const jobs = orders.map((order, index) =>
      jobOf({
        id: `j-${index + 1}`,
        orderId: order.id,
        costUsd: (index + 1) * 0.1,
      }),
    );

    const result = computeStats({ orders, jobs, incidents: [] });

    expect(result.topOrders).toHaveLength(10);
    expect(result.topOrders[0]?.slug).toBe('o-12');
    expect(result.topOrders[9]?.slug).toBe('o-3');
  });

  it('counts flaky check pass events in totals and byLine and respects filters', () => {
    const orders = [
      orderOf({ id: 'o1', line: 'fast' }),
      orderOf({ id: 'o2', line: 'standard' }),
      orderOf({
        id: 'o-old',
        line: 'fast',
        createdAt: '2026-12-01T00:00:00.000Z',
      }),
    ];
    const jobs = [
      jobOf({ id: 'j1', orderId: 'o1' }),
      jobOf({ id: 'j2', orderId: 'o2' }),
    ];
    const steps = [
      {
        orderId: 'o1',
        evidence: [
          {
            kind: 'check' as const,
            name: 'bun test',
            commit: 'abc',
            flaky: true,
            retries: 1,
          },
          { kind: 'check' as const, name: 'bun lint', commit: 'abc' },
        ],
      },
      {
        orderId: 'o1',
        evidence: [
          {
            kind: 'check' as const,
            name: 'bun test',
            commit: 'def',
            flaky: true,
            retries: 2,
          },
        ],
      },
      {
        orderId: 'o2',
        evidence: [
          {
            kind: 'check' as const,
            name: 'bun test',
            commit: 'ghi',
            flaky: true,
            retries: 1,
          },
        ],
      },
      {
        orderId: 'o-old',
        evidence: [
          {
            kind: 'check' as const,
            name: 'bun test',
            commit: 'old',
            flaky: true,
            retries: 1,
          },
        ],
      },
      { orderId: 'o2', evidence: null },
    ];

    const all = computeStats({ orders, jobs, incidents: [], steps });
    expect(all.totals.flakyChecks).toBe(4);
    expect(all.byLine.find((row) => row.line === 'fast')?.flakyChecks).toBe(3);
    expect(all.byLine.find((row) => row.line === 'standard')?.flakyChecks).toBe(
      1,
    );

    const filtered = computeStats({
      orders,
      jobs,
      incidents: [],
      steps,
      line: 'fast',
      since: '2d',
      sinceIso: '2026-12-18T12:00:00.000Z',
    });
    expect(filtered.totals.flakyChecks).toBe(2);
    expect(filtered.byLine).toHaveLength(1);
    expect(filtered.byLine[0]?.flakyChecks).toBe(2);
  });
});
