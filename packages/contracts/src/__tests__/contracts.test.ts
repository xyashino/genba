import { parseReply } from '@repo/contract-kit/reply';
import { describe, expect, expectTypeOf, it } from 'vitest';
import { statsContract } from '../factory.contract.ts';
import type { StatsBody } from '../factory.contract.ts';
import {
  incidentSchema,
  resolveIncidentContract,
} from '../incidents.contract.ts';
import {
  completeJobContract,
  getOrderContract,
  jobSchema,
} from '../jobs.contract.ts';
import {
  operatorDoneContract,
  operatorRequestSchema,
} from '../operator.contract.ts';
import { importOrdersContract, workOrderSchema } from '../orders.contract.ts';
import type { WorkOrder } from '../orders.contract.ts';

const SAMPLE_ORDER = {
  id: 'ord-1',
  slug: 'add-login',
  title: 'Add login flow',
  body: 'Implement OAuth login',
  line: 'standard',
  type: null,
  priority: 'high' as const,
  status: 'delivered' as const,
  parentSlug: null,
  planId: 'plan-1',
  prUrl: 'https://github.com/org/repo/pull/12',
  prNumber: 12,
  prOutcome: 'merged' as const,
  createdAt: '2026-11-27T10:00:00Z',
  updatedAt: '2026-11-27T11:00:00Z',
  startedAt: '2026-11-27T10:05:00Z',
  deliveredAt: '2026-11-27T10:40:00Z',
  mergedAt: '2026-11-27T11:00:00Z',
};

describe('Unified wire contracts', () => {
  it('validates work orders, import payloads, and typed replies', () => {
    const parsed = workOrderSchema.parse(SAMPLE_ORDER);
    expect(parsed.prOutcome).toBe('merged');
    expectTypeOf(parsed).toEqualTypeOf<WorkOrder>();

    const imported = importOrdersContract.in.body.parse({
      orders: [
        {
          slug: 'fix-bug',
          title: 'Fix null crash',
          body: 'Handle empty input',
          line: 'fast',
        },
      ],
    });
    expect(imported.orders[0]?.priority).toBe('medium');
    expect(imported.orders[0]?.type).toBeNull();

    const typed = importOrdersContract.in.body.parse({
      orders: [
        {
          slug: 'add-flag',
          title: 'Add flag',
          body: 'Add feature flag',
          line: 'fast',
          type: 'feat',
        },
      ],
    });
    expect(typed.orders[0]?.type).toBe('feat');

    expect(
      importOrdersContract.in.body.safeParse({
        orders: [
          {
            slug: 'bad-type',
            title: 'Bad type',
            body: 'Bad type',
            line: 'fast',
            type: 'feature',
          },
        ],
      }).success,
    ).toBe(false);

    const reply = parseReply(getOrderContract, 404, {
      code: 404,
      type: 'not_found',
      message: 'order missing',
    });
    expect(reply.ok).toBe(true);
  });

  it('validates jobs with runner, model, tier, and duration', () => {
    const job = jobSchema.parse({
      id: 'job-1',
      orderId: 'ord-1',
      stepId: 'step-1',
      cellId: 'cell-a1',
      stationId: 'build',
      attempt: 2,
      status: 'completed',
      runner: 'claude',
      model: 'sonnet',
      tier: 'strong',
      durationMs: 42000,
      startedAt: '2026-11-27T10:05:00Z',
      finishedAt: '2026-11-27T10:05:42Z',
    });
    expect(job.tier).toBe('strong');
    expect(
      completeJobContract.in.body.safeParse({
        cellId: 'cell-a1',
        durationMs: 1000,
        outcome: { kind: 'passed' },
      }).success,
    ).toBe(true);
  });

  it('validates incidents with forge links and diagnosis', () => {
    const incident = incidentSchema.parse({
      id: 'inc-1',
      orderId: 'ord-1',
      stepId: 'step-1',
      reason: 'step_retries_exhausted',
      triageOwner: 'supervisor',
      summary: 'Build failed after 3 attempts',
      diagnosis: 'Retried build 3 times on flaky test',
      issueUrl: 'https://github.com/org/repo/issues/99',
      draftPrUrl: 'https://github.com/org/repo/pull/100',
      resolution: null,
      createdAt: '2026-11-27T10:30:00Z',
      resolvedAt: null,
    });
    expect(incident.reason).toBe('step_retries_exhausted');
    expect(
      resolveIncidentContract.in.body.safeParse({
        resolution: 'retry_step',
      }).success,
    ).toBe(true);
  });

  it('validates operator guard violations', () => {
    const guardReply = parseReply(operatorDoneContract, 422, {
      code: 422,
      type: 'guard_failed',
      violations: ['missing required heading: Checks'],
    });
    expect(guardReply.ok).toBe(true);
  });
});

describe('operator request', () => {
  it('accepts a verb with its contract body', () => {
    const request = operatorRequestSchema.parse({
      verb: 'incident',
      resolution: 'escalate',
      diagnosis: 'env broken',
    });

    expect(request.verb).toBe('incident');
  });

  it('rejects an unknown verb, a missing verdict, and empty feedback', () => {
    for (const request of [
      { verb: 'x' },
      { verb: 'verdict' },
      { verb: 'verdict', verdict: 'fail', feedback: '' },
    ]) {
      expect(operatorRequestSchema.safeParse(request).success).toBe(false);
    }
  });

  it('lets the Cell fill verdict feedback and incident diagnosis', () => {
    for (const request of [
      { verb: 'verdict', verdict: 'pass' },
      { verb: 'incident', resolution: 'escalate' },
    ]) {
      expect(operatorRequestSchema.safeParse(request).success).toBe(true);
    }
  });
});

describe('stats contract', () => {
  it('validates optional line and since filters and typed stats replies', () => {
    const query = statsContract.in.query.parse({ line: 'fast', since: '7d' });
    expect(query).toEqual({ line: 'fast', since: '7d' });
    expect(statsContract.in.query.parse({})).toEqual({});

    const payload: StatsBody = {
      filters: {
        line: 'fast',
        since: '7d',
        sinceIso: '2026-12-13T10:00:00.000Z',
      },
      totals: {
        orders: 1,
        ordersByStatus: {
          queued: 0,
          running: 0,
          blocked: 0,
          delivered: 1,
          merged: 0,
          closed: 0,
          cancelled: 0,
        },
        jobs: 2,
        passedJobs: 1,
        failedJobs: 1,
        envErrorJobs: 0,
        retries: 1,
        flakyChecks: 0,
        durationMs: 12000,
        costUsd: 0.42,
        usage: {
          inputTokens: 100,
          outputTokens: 50,
          cacheReadTokens: 20,
          cacheWriteTokens: 5,
        },
        missingCostJobs: 1,
        missingUsageJobs: 1,
      },
      byLine: [
        {
          line: 'fast',
          orders: 1,
          delivered: 1,
          merged: 0,
          closed: 0,
          blocked: 0,
          jobs: 2,
          passedJobs: 1,
          failedJobs: 1,
          envErrorJobs: 0,
          passRate: 0.5,
          retries: 1,
          flakyChecks: 0,
          durationMs: 12000,
          costUsd: 0.42,
          usage: {
            inputTokens: 100,
            outputTokens: 50,
            cacheReadTokens: 20,
            cacheWriteTokens: 5,
          },
          missingCostJobs: 1,
          missingUsageJobs: 1,
        },
      ],
      byRunnerModel: [
        {
          runner: 'claude',
          model: 'sonnet',
          jobs: 2,
          failures: 1,
          envErrorJobs: 0,
          durationMs: 12000,
          costUsd: 0.42,
          usage: {
            inputTokens: 100,
            outputTokens: 50,
            cacheReadTokens: 20,
            cacheWriteTokens: 5,
          },
          missingCostJobs: 1,
          missingUsageJobs: 1,
        },
      ],
      topOrders: [
        {
          slug: 'add-login',
          title: 'Add login',
          line: 'fast',
          status: 'delivered',
          jobs: 2,
          retries: 1,
          durationMs: 12000,
          costUsd: 0.42,
          usage: {
            inputTokens: 100,
            outputTokens: 50,
            cacheReadTokens: 20,
            cacheWriteTokens: 5,
          },
        },
      ],
    };

    const reply = parseReply(statsContract, 200, { code: 200, ...payload });
    expect(reply.ok).toBe(true);
    expectTypeOf(payload.totals.costUsd).toEqualTypeOf<number>();

    const invalid = parseReply(statsContract, 400, {
      code: 400,
      type: 'invalid',
      message: 'bad since',
    });
    expect(invalid.ok).toBe(true);
  });
});
