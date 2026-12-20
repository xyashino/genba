import { describe, expect, it } from 'vitest';
import { createSystemClock } from '@repo/host/process/system-clock';
import { createTokenAuth } from '../../src/adapters/auth/token-auth.adapter.ts';
import { createEventBus } from '../../src/adapters/memory/event-bus.adapter.ts';
import { createSqliteStore } from '../../src/adapters/sqlite/store.ts';
import { createApp } from '../../src/app.ts';
import { createLineLoader } from '../../src/application/core/lines.ts';
import type { Supervisor } from '../../src/application/services/cells/supervisor.ts';
import { requeueJob } from '../../src/application/services/orders/requeue-job.ts';
import { createTransport } from '../../src/bootstrap/transport.ts';

const PORT = 7072;
const CLI_TOKEN = 'cli-token';
const CELL_1_TOKEN = 'cell-1-token';
const CELL_2_TOKEN = 'cell-2-token';

const LOCKED_LINE = `name: locked
description: Station with shared lock
operators:
  builder:
    profile: builder
    runner: claude
    timeout: 30m
    permission: write
stations:
  - id: e2e
    kind: operator
    operator: builder
    locks:
      - e2e-db
deliver:
  commit: e2e.commit
  report: e2e.report
`;

const SECOND_LOCKED_LINE = `name: locked-alt
description: Another line sharing the same lock
operators:
  builder:
    profile: builder
    runner: claude
    timeout: 30m
    permission: write
stations:
  - id: verify
    kind: inspection
    timeout: 10m
    exec:
      - echo ok
    locks:
      - e2e-db
deliver:
  report: verify.report
`;

const CAPPED_LINE = `name: capped
description: Station with maxConcurrency
operators:
  builder:
    profile: builder
    runner: claude
    timeout: 30m
    permission: write
stations:
  - id: build
    kind: operator
    operator: builder
    maxConcurrency: 1
deliver:
  commit: build.commit
  report: build.report
`;

const FREE_LINE = `name: free
description: Station with no locks
operators:
  builder:
    profile: builder
    runner: claude
    timeout: 30m
    permission: write
stations:
  - id: unit
    kind: operator
    operator: builder
deliver:
  commit: unit.commit
  report: unit.report
`;

const LINES: Record<string, string> = {
  '.genba/lines/locked.yml': LOCKED_LINE,
  '.genba/lines/locked-alt.yml': SECOND_LOCKED_LINE,
  '.genba/lines/capped.yml': CAPPED_LINE,
  '.genba/lines/free.yml': FREE_LINE,
};

const createSchedulerHarness = () => {
  const store = createSqliteStore(':memory:');
  const clock = createSystemClock();
  const events = createEventBus();
  let ids = 0;
  const newId = (prefix: string) => `${prefix}-${(ids += 1)}`;
  const lineOf = createLineLoader((path) => LINES[path]);
  const cellOfToken = (token: string) => {
    if (token === CELL_1_TOKEN) return 'cell-1';
    if (token === CELL_2_TOKEN) return 'cell-2';
    return undefined;
  };
  const supervisor: Supervisor = {
    recover: async () => undefined,
    scale: async () => undefined,
    reconcile: async () => undefined,
    status: () => ({ desired: 0, crashLoop: false, cells: [] }),
    cellOfToken,
    isStopping: () => false,
    setRunner: () => undefined,
    stopCellOfJob: async () => undefined,
    stopAll: async () => undefined,
  };
  const context = {
    store,
    clock,
    newId,
    publish: events.publish,
    lineOf,
  };
  const app = createApp(
    createTransport({
      ...context,
      supervisor,
      events,
      repoRoot: '/repo',
      shutdown: () => undefined,
      auth: createTokenAuth(CLI_TOKEN, cellOfToken),
    }),
    { port: PORT },
  );
  const call = async (
    method: 'GET' | 'POST',
    path: string,
    token: string,
    body?: unknown,
  ) => {
    const response = await app.request(`/api/v1${path}`, {
      method,
      headers: {
        host: `127.0.0.1:${PORT}`,
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return {
      status: response.status,
      body: (await response.json()) as unknown,
    };
  };
  const importOrders = async (
    orders: {
      slug: string;
      line: string;
      priority?: 'low' | 'medium' | 'high' | 'critical';
    }[],
  ) => {
    const reply = await call('POST', '/orders/import', CLI_TOKEN, {
      orders: orders.map((order) => ({
        title: order.slug,
        body: 'body',
        ...order,
      })),
    });
    expect(reply.status, JSON.stringify(reply.body)).toBe(200);
  };
  const claim = async (cellId: string, token: string) => {
    const reply = await call('POST', '/cells/claims', token, { cellId });
    return (
      reply.body as {
        assignment: null | {
          job: { id: string; stationId: string };
          order: { slug: string };
        };
      }
    ).assignment;
  };
  const finish = (
    cellId: string,
    token: string,
    jobId: string,
    outcome: object,
  ) =>
    call('POST', `/jobs/${jobId}/complete`, token, {
      cellId,
      durationMs: 1,
      outcome,
    });
  const requeue = (jobId: string) => {
    const job = store.findJob(jobId)!;
    requeueJob(context, job, true);
  };
  return { importOrders, claim, finish, requeue };
};

describe('Station locks and maxConcurrency scheduling', () => {
  it('serializes two queued orders whose next station shares a lock', async () => {
    const harness = createSchedulerHarness();
    await harness.importOrders([
      { slug: 'first', line: 'locked', priority: 'high' },
      { slug: 'second', line: 'locked', priority: 'medium' },
    ]);

    const first = await harness.claim('cell-1', CELL_1_TOKEN);
    const second = await harness.claim('cell-2', CELL_2_TOKEN);

    expect(first?.order.slug).toBe('first');
    expect(second).toBeNull();
  });

  it('serializes locks across different lines', async () => {
    const harness = createSchedulerHarness();
    await harness.importOrders([
      { slug: 'first', line: 'locked', priority: 'high' },
      { slug: 'second', line: 'locked-alt', priority: 'medium' },
    ]);

    const first = await harness.claim('cell-1', CELL_1_TOKEN);
    const second = await harness.claim('cell-2', CELL_2_TOKEN);

    expect(first?.order.slug).toBe('first');
    expect(second).toBeNull();
  });

  it('enforces maxConcurrency per line and station', async () => {
    const harness = createSchedulerHarness();
    await harness.importOrders([
      { slug: 'first', line: 'capped', priority: 'high' },
      { slug: 'second', line: 'capped', priority: 'medium' },
    ]);

    const first = await harness.claim('cell-1', CELL_1_TOKEN);
    const second = await harness.claim('cell-2', CELL_2_TOKEN);

    expect(first?.order.slug).toBe('first');
    expect(second).toBeNull();
  });

  it('claims a lower-ranked order whose station does not need the held lock', async () => {
    const harness = createSchedulerHarness();
    await harness.importOrders([
      { slug: 'locked-1', line: 'locked', priority: 'critical' },
      { slug: 'locked-2', line: 'locked', priority: 'high' },
      { slug: 'free-3', line: 'free', priority: 'low' },
    ]);

    const first = await harness.claim('cell-1', CELL_1_TOKEN);
    const second = await harness.claim('cell-2', CELL_2_TOKEN);

    expect(first?.order.slug).toBe('locked-1');
    expect(second?.order.slug).toBe('free-3');
  });

  it('releases the lock when the holding job completes', async () => {
    const harness = createSchedulerHarness();
    await harness.importOrders([
      { slug: 'first', line: 'locked', priority: 'high' },
      { slug: 'second', line: 'locked', priority: 'medium' },
    ]);
    const first = await harness.claim('cell-1', CELL_1_TOKEN);

    await harness.finish('cell-1', CELL_1_TOKEN, first!.job.id, {
      kind: 'passed',
      summary: 'done',
    });
    const deliverJob = await harness.claim('cell-1', CELL_1_TOKEN);
    const waiting = await harness.claim('cell-2', CELL_2_TOKEN);

    expect(deliverJob?.order.slug).toBe('first');
    expect(deliverJob?.job.stationId).toBe('deliver');
    expect(waiting?.order.slug).toBe('second');
    expect(waiting?.job.stationId).toBe('e2e');
  });

  it('releases the lock when the holding job fails and allows side stations', async () => {
    const harness = createSchedulerHarness();
    await harness.importOrders([
      { slug: 'first', line: 'locked', priority: 'high' },
      { slug: 'second', line: 'locked', priority: 'medium' },
    ]);
    const first = await harness.claim('cell-1', CELL_1_TOKEN);

    await harness.finish('cell-1', CELL_1_TOKEN, first!.job.id, {
      kind: 'blocked',
      reason: 'needs help',
    });
    const sideJob = await harness.claim('cell-1', CELL_1_TOKEN);
    const waiting = await harness.claim('cell-2', CELL_2_TOKEN);

    expect(sideJob?.order.slug).toBe('first');
    expect(sideJob?.job.stationId).toBe('escalate');
    expect(waiting?.order.slug).toBe('second');
  });

  it('releases the lock when the holding job is requeued after a crash', async () => {
    const harness = createSchedulerHarness();
    await harness.importOrders([
      { slug: 'first', line: 'locked', priority: 'high' },
      { slug: 'second', line: 'locked', priority: 'medium' },
    ]);
    const first = await harness.claim('cell-1', CELL_1_TOKEN);

    harness.requeue(first!.job.id);
    const reclaimed = await harness.claim('cell-2', CELL_2_TOKEN);

    expect(reclaimed?.order.slug).toBe('first');
  });
});
