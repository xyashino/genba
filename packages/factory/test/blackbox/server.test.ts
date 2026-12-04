import { describe, expect, it } from 'vitest';
import { CELL_TOKEN, createTestApp } from '../support/test-app.ts';

const ORDER = {
  slug: 'add-login',
  title: 'Add login',
  body: 'body',
  line: 'standard',
};

const GATE_OUTCOME = {
  kind: 'passed',
  summary: '1 check(s) passed',
  evidence: [{ kind: 'check', name: 'make test', commit: 'abc1234' }],
};

const FAILURE = 'toolchain missing';
const DIAGNOSIS = 'install node 22';
const CAPPED = { project: 'genba-test', defaults: { maxOrderCostUsd: 1 } };

type Call = ReturnType<typeof createTestApp>['call'];

const child = (slug: string, parentSlug: string) => ({
  ...ORDER,
  slug,
  title: slug,
  parentSlug,
});

const replyOf = async (response: Promise<Response>) => {
  const settled = await response;
  return { status: settled.status, body: (await settled.json()) as unknown };
};

const deliveredBy = (prNumber: number) => [
  { kind: 'passed', summary: 'built' },
  GATE_OUTCOME,
  { kind: 'passed', summary: 'audited' },
  {
    kind: 'passed',
    summary: 'delivered',
    prUrl: `https://github.com/org/repo/pull/${prNumber}`,
    prNumber,
  },
];

const runJobs = async (
  call: ReturnType<typeof createTestApp>['call'],
  outcomes: object[],
) => {
  for (const outcome of outcomes) {
    const claim = await replyOf(
      call('POST', '/cells/claims', {
        token: CELL_TOKEN,
        body: { cellId: 'cell-1' },
      }),
    );
    const jobId = (claim.body as { assignment: { job: { id: string } } })
      .assignment.job.id;
    await call('POST', `/jobs/${jobId}/complete`, {
      token: CELL_TOKEN,
      body: { cellId: 'cell-1', durationMs: 1, outcome },
    });
  }
};

const deliver = async (
  call: ReturnType<typeof createTestApp>['call'],
  slug: string,
  prNumber: number,
) => {
  await call('POST', '/orders/import', {
    body: { orders: [{ ...ORDER, slug }] },
  });
  await runJobs(call, deliveredBy(prNumber));
};

const itemOf = (body: unknown, slug: string) =>
  (body as { items: { slug: string }[] }).items.find(
    (item) => item.slug === slug,
  );

const statusesBySlug = (body: unknown) =>
  Object.fromEntries(
    (body as { items: { slug: string; status: string }[] }).items.map(
      (item) => [item.slug, item.status],
    ),
  );

const claim = (call: Call) =>
  replyOf(
    call('POST', '/cells/claims', {
      token: CELL_TOKEN,
      body: { cellId: 'cell-1' },
    }),
  );

const finish = (call: Call, jobId: string, outcome: object) =>
  replyOf(
    call('POST', `/jobs/${jobId}/complete`, {
      token: CELL_TOKEN,
      body: { cellId: 'cell-1', durationMs: 1, outcome },
    }),
  );

const jobIdOf = (reply: { body: unknown }) =>
  (reply.body as { assignment: { job: { id: string } } }).assignment.job.id;

const blockParent = async (call: Call) => {
  await finish(call, jobIdOf(await claim(call)), {
    kind: 'blocked',
    reason: 'needs a human',
  });
  await finish(call, jobIdOf(await claim(call)), {
    kind: 'escalated',
    issueUrl: null,
    draftPrUrl: null,
    warning: null,
  });
};

const completeClaimed = async (call: Call, outcome: object) => {
  await finish(call, jobIdOf(await claim(call)), outcome);
};

const openIncidentId = async (call: Call): Promise<string> => {
  const open = await replyOf(call('GET', '/incidents'));
  return (open.body as { items: { id: string }[] }).items[0]!.id;
};

const blockedByFailure = async (call: Call): Promise<string> => {
  await call('POST', '/orders/import', { body: { orders: [ORDER] } });
  await completeClaimed(call, { kind: 'env_error', detail: FAILURE });
  await completeClaimed(call, {
    kind: 'escalated',
    issueUrl: null,
    draftPrUrl: null,
    warning: null,
  });
  return openIncidentId(call);
};

const blockedAfterMechanicHandsBack = async (call: Call): Promise<string> => {
  await call('POST', '/orders/import', { body: { orders: [ORDER] } });
  await completeClaimed(call, { kind: 'failed', feedback: FAILURE });
  await completeClaimed(call, { kind: 'failed', feedback: FAILURE });
  await completeClaimed(call, {
    kind: 'resolved',
    resolution: 'restart_from_step',
    diagnosis: DIAGNOSIS,
    stationId: 'nowhere',
  });
  await completeClaimed(call, {
    kind: 'escalated',
    issueUrl: null,
    draftPrUrl: null,
    warning: null,
  });
  return openIncidentId(call);
};

const claimWith = (call: Call, quotas: object[]) =>
  replyOf(
    call('POST', '/cells/claims', {
      token: CELL_TOKEN,
      body: { cellId: 'cell-1', quotas },
    }),
  );

const finishWithCost = (
  call: Call,
  jobId: string,
  costUsd: number | undefined,
  outcome: object,
) =>
  replyOf(
    call('POST', `/jobs/${jobId}/complete`, {
      token: CELL_TOKEN,
      body: {
        cellId: 'cell-1',
        durationMs: 1,
        ...(costUsd === undefined ? {} : { costUsd }),
        outcome,
      },
    }),
  );

const detailOf = async (call: Call) =>
  (await replyOf(call('GET', '/orders/add-login'))).body as {
    order: { status: string };
    jobs: { stationId: string }[];
  };

describe('factory server', () => {
  it.each([
    ['a browser', { origin: 'http://127.0.0.1:7072' }],
    ['a rebound host name', { host: 'evil.test:7072' }],
  ])('refuses %s', async (_, headers) => {
    const { call } = createTestApp();

    const reply = await replyOf(call('GET', '/health', { headers }));

    expect(reply).toMatchObject({ status: 403, body: { type: 'forbidden' } });
  });

  it('tells a stranger nothing about which routes exist', async () => {
    const { call } = createTestApp();

    const reply = await replyOf(call('GET', '/nope', { token: 'guess' }));

    expect(reply).toMatchObject({
      status: 401,
      body: { type: 'unauthorized' },
    });
  });

  it('answers an unknown route with not_found', async () => {
    const { call } = createTestApp();

    const reply = await replyOf(call('GET', '/nope'));

    expect(reply).toMatchObject({ status: 404, body: { type: 'not_found' } });
  });

  it.each([
    ['a Cell from a human route', 'GET', '/orders', CELL_TOKEN],
    ['the CLI from a Cell route', 'POST', '/cells/claims', undefined],
  ] as const)('keeps %s', async (_, method, path, token) => {
    const { call } = createTestApp();

    const reply = await replyOf(
      call(method, path, {
        token,
        body: method === 'POST' ? { cellId: 'cell-1' } : undefined,
      }),
    );

    expect(reply.status).toBe(403);
  });

  it('keeps a Cell from claiming under another name', async () => {
    const { call } = createTestApp();

    const reply = await replyOf(
      call('POST', '/cells/claims', {
        token: CELL_TOKEN,
        body: { cellId: 'cell-2' },
      }),
    );

    expect(reply.status).toBe(403);
  });

  it('names the field of an invalid request', async () => {
    const { call } = createTestApp();

    const reply = await replyOf(
      call('POST', '/cells/scale', { body: { count: -1 } }),
    );

    expect(reply).toMatchObject({
      status: 400,
      body: { type: 'invalid', message: expect.stringContaining('count') },
    });
  });

  it('takes an order from import to a claimed job', async () => {
    const { call } = createTestApp();
    await call('POST', '/orders/import', { body: { orders: [ORDER] } });

    const claim = await replyOf(
      call('POST', '/cells/claims', {
        token: CELL_TOKEN,
        body: { cellId: 'cell-1' },
      }),
    );
    const detail = await replyOf(call('GET', '/orders/add-login'));

    expect(claim.body).toMatchObject({
      assignment: { job: { stationId: 'build' } },
    });
    expect(detail.body).toMatchObject({
      order: { status: 'running' },
      jobs: [{ cellId: 'cell-1' }],
    });
  });

  it('refuses an order whose body holds a secret and imports nothing', async () => {
    const { call } = createTestApp();
    // Built at runtime so the repo's own scans never see a whole token in source.
    const token = 'ghp_' + 'd'.repeat(36);

    const reply = await replyOf(
      call('POST', '/orders/import', {
        body: { orders: [{ ...ORDER, body: `use ${token}` }] },
      }),
    );
    const listed = await replyOf(call('GET', '/orders'));

    expect(reply).toMatchObject({
      status: 422,
      body: {
        type: 'secret_found',
        message: expect.stringContaining(
          'GitHub token in order add-login body',
        ),
      },
    });
    expect(JSON.stringify(reply.body)).not.toContain(token);
    expect(listed.body).toMatchObject({ items: [] });
  });

  it('clears a gate evidence when a later station sends the order back', async () => {
    const { call } = createTestApp();
    await call('POST', '/orders/import', { body: { orders: [ORDER] } });
    const claim = () =>
      replyOf(
        call('POST', '/cells/claims', {
          token: CELL_TOKEN,
          body: { cellId: 'cell-1' },
        }),
      );
    const finish = (jobId: string, outcome: object) =>
      replyOf(
        call('POST', `/jobs/${jobId}/complete`, {
          token: CELL_TOKEN,
          body: { cellId: 'cell-1', durationMs: 1, outcome },
        }),
      );
    const gateEvidence = (reply: { body: unknown }) =>
      (
        reply.body as {
          assignment: { steps: { stationId: string; evidence: unknown }[] };
        }
      ).assignment.steps.find((step) => step.stationId === 'quality-gate')
        ?.evidence;
    const evidence = [{ kind: 'check', name: 'make test', commit: 'abc1234' }];

    const build = await claim();
    await finish(
      (build.body as { assignment: { job: { id: string } } }).assignment.job.id,
      {
        kind: 'passed',
        summary: 'built',
      },
    );
    const gate = await claim();
    await finish(
      (gate.body as { assignment: { job: { id: string } } }).assignment.job.id,
      {
        kind: 'passed',
        summary: '1 check(s) passed',
        evidence,
      },
    );
    const audit = await claim();
    const auditJob = (audit.body as { assignment: { job: { id: string } } })
      .assignment.job.id;
    const beforeRewind = gateEvidence(audit);
    await finish(auditJob, { kind: 'failed', feedback: 'scope creep' });
    const retry = await claim();

    expect(beforeRewind).toEqual(evidence);
    expect(
      (retry.body as { assignment: { job: { stationId: string } } }).assignment
        .job.stationId,
    ).toBe('build');
    expect(gateEvidence(retry)).toBeNull();
  });

  it('cancels a queued order once', async () => {
    const { call } = createTestApp();
    await call('POST', '/orders/import', { body: { orders: [ORDER] } });

    const first = await replyOf(call('POST', '/orders/add-login/cancel'));
    const second = await replyOf(call('POST', '/orders/add-login/cancel'));

    expect(first.body).toMatchObject({ order: { status: 'cancelled' } });
    expect(second).toMatchObject({
      status: 409,
      body: { type: 'invalid_state' },
    });
  });

  it('marks a delivered order merged once its PR is merged', async () => {
    const { call } = createTestApp();
    await deliver(call, 'ship-login', 7);

    const sync = await replyOf(
      call('POST', '/orders/sync-prs', {
        body: { updates: [{ slug: 'ship-login', outcome: 'merged' }] },
      }),
    );
    const detail = await replyOf(call('GET', '/orders/ship-login'));

    expect(sync.body).toEqual({
      code: 200,
      updated: [{ slug: 'ship-login', status: 'merged' }],
      skipped: [],
    });
    expect(detail.body).toMatchObject({
      order: { status: 'merged', prOutcome: 'merged' },
    });
    expect(
      (detail.body as { order: { mergedAt: string | null } }).order.mergedAt,
    ).not.toBeNull();
  });

  it('marks a delivered order closed when its PR is closed unmerged', async () => {
    const { call } = createTestApp();
    await deliver(call, 'drop-login', 8);

    const sync = await replyOf(
      call('POST', '/orders/sync-prs', {
        body: { updates: [{ slug: 'drop-login', outcome: 'closed' }] },
      }),
    );
    const detail = await replyOf(call('GET', '/orders/drop-login'));

    expect(sync.body).toEqual({
      code: 200,
      updated: [{ slug: 'drop-login', status: 'closed' }],
      skipped: [],
    });
    expect(detail.body).toMatchObject({
      order: { status: 'closed', prOutcome: 'closed', mergedAt: null },
    });
  });

  it('skips orders that are not delivered and unknown slugs', async () => {
    const { call } = createTestApp();
    await call('POST', '/orders/import', { body: { orders: [ORDER] } });

    const sync = await replyOf(
      call('POST', '/orders/sync-prs', {
        body: {
          updates: [
            { slug: 'add-login', outcome: 'merged' },
            { slug: 'no-such-order', outcome: 'closed' },
          ],
        },
      }),
    );
    const detail = await replyOf(call('GET', '/orders/add-login'));

    expect(sync.body).toEqual({
      code: 200,
      updated: [],
      skipped: ['add-login', 'no-such-order'],
    });
    expect(detail.body).toMatchObject({ order: { status: 'queued' } });
  });

  it('keeps a child of a parent closed unmerged queued', async () => {
    const { call } = createTestApp();
    await deliver(call, 'drop-login', 8);
    await call('POST', '/orders/import', {
      body: {
        orders: [{ ...ORDER, slug: 'add-logout', parentSlug: 'drop-login' }],
      },
    });
    await call('POST', '/orders/sync-prs', {
      body: { updates: [{ slug: 'drop-login', outcome: 'closed' }] },
    });

    const claim = await replyOf(
      call('POST', '/cells/claims', {
        token: CELL_TOKEN,
        body: { cellId: 'cell-1' },
      }),
    );
    const detail = await replyOf(call('GET', '/orders/add-logout'));

    expect(claim.body).toMatchObject({ assignment: null });
    expect(detail.body).toMatchObject({ order: { status: 'queued' } });
  });

  it('cancels queued children at every level when the parent is cancelled', async () => {
    const { call } = createTestApp();
    await call('POST', '/orders/import', {
      body: {
        orders: [
          ORDER,
          child('add-form', 'add-login'),
          child('add-form-tests', 'add-form'),
        ],
      },
    });

    const cancelled = await replyOf(call('POST', '/orders/add-login/cancel'));
    const listed = await replyOf(call('GET', '/orders'));

    expect(cancelled.body).toMatchObject({ order: { status: 'cancelled' } });
    expect(statusesBySlug(listed.body)).toEqual({
      'add-login': 'cancelled',
      'add-form': 'cancelled',
      'add-form-tests': 'cancelled',
    });
  });

  it('keeps queued children of a blocked parent and names the parent they wait on', async () => {
    const { call } = createTestApp();
    await call('POST', '/orders/import', {
      body: { orders: [ORDER, child('add-form', 'add-login')] },
    });
    await blockParent(call);

    const listed = await replyOf(call('GET', '/orders'));
    const detail = await replyOf(call('GET', '/orders/add-form'));

    expect(itemOf(listed.body, 'add-login')).toMatchObject({
      status: 'blocked',
      waitingOn: null,
    });
    expect(itemOf(listed.body, 'add-form')).toMatchObject({
      status: 'queued',
      waitingOn: { slug: 'add-login', status: 'blocked' },
    });
    expect(detail.body).toMatchObject({
      order: { status: 'queued' },
      waitingOn: { slug: 'add-login', status: 'blocked' },
    });
  });

  it('names a queued parent in the wait reason of its child', async () => {
    const { call } = createTestApp();
    await call('POST', '/orders/import', {
      body: { orders: [ORDER, child('add-form', 'add-login')] },
    });

    const listed = await replyOf(call('GET', '/orders'));

    expect(itemOf(listed.body, 'add-form')).toMatchObject({
      waitingOn: { slug: 'add-login', status: 'queued' },
    });
  });

  it('cancels queued children when the blocked parent is resolved as cancel', async () => {
    const { call } = createTestApp();
    await call('POST', '/orders/import', {
      body: {
        orders: [
          ORDER,
          child('add-form', 'add-login'),
          child('add-form-tests', 'add-form'),
        ],
      },
    });
    await blockParent(call);
    const open = await replyOf(call('GET', '/incidents?openOnly=true'));
    const incidentId = (open.body as { items: { id: string }[] }).items[0]!.id;

    const resolved = await replyOf(
      call('POST', `/incidents/${incidentId}/resolve`, {
        body: { resolution: 'cancel' },
      }),
    );
    const listed = await replyOf(call('GET', '/orders'));

    expect(resolved.status).toBe(200);
    expect(statusesBySlug(listed.body)).toEqual({
      'add-login': 'cancelled',
      'add-form': 'cancelled',
      'add-form-tests': 'cancelled',
    });
  });

  it.each(['restart_from_step', 'retry_step', 'restart_from_scratch'])(
    'hands the failure to the rerun when a %s has no diagnosis',
    async (resolution) => {
      const { call } = createTestApp();
      const incidentId = await blockedByFailure(call);

      const resolved = await replyOf(
        call('POST', `/incidents/${incidentId}/resolve`, {
          body: { resolution, stepId: 'build' },
        }),
      );
      const rerun = await claim(call);

      expect(resolved.body).toMatchObject({ incident: { diagnosis: null } });
      expect(rerun.body).toMatchObject({
        assignment: { job: { stationId: 'build' }, feedback: FAILURE },
      });
    },
  );

  it('keeps a written diagnosis over the failure text', async () => {
    const { call } = createTestApp();
    const incidentId = await blockedByFailure(call);

    const resolved = await replyOf(
      call('POST', `/incidents/${incidentId}/resolve`, {
        body: {
          resolution: 'restart_from_step',
          stepId: 'build',
          diagnosis: DIAGNOSIS,
        },
      }),
    );
    const rerun = await claim(call);

    expect(resolved.body).toMatchObject({
      incident: { diagnosis: DIAGNOSIS },
    });
    expect(rerun.body).toMatchObject({
      assignment: { feedback: DIAGNOSIS },
    });
  });

  it('keeps a diagnosis already on the incident over the failure text', async () => {
    const { call } = createTestApp();
    const incidentId = await blockedAfterMechanicHandsBack(call);

    const resolved = await replyOf(
      call('POST', `/incidents/${incidentId}/resolve`, {
        body: { resolution: 'restart_from_step', stepId: 'build' },
      }),
    );
    const rerun = await claim(call);

    expect(resolved.body).toMatchObject({
      incident: { diagnosis: DIAGNOSIS },
    });
    expect(rerun.body).toMatchObject({
      assignment: { job: { stationId: 'build' }, feedback: DIAGNOSIS },
    });
  });

  it('lists incidents when openOnly is false', async () => {
    const { call } = createTestApp();

    const reply = await replyOf(call('GET', '/incidents?openOnly=false'));

    expect(reply.body).toEqual({ code: 200, items: [], nextCursor: null });
  });

  it('persists session, cost and usage on completed jobs and includes them in assignments', async () => {
    const { call } = createTestApp();
    await call('POST', '/orders/import', { body: { orders: [ORDER] } });
    const first = await replyOf(
      call('POST', '/cells/claims', {
        token: CELL_TOKEN,
        body: { cellId: 'cell-1' },
      }),
    );
    const firstJobId = (first.body as { assignment: { job: { id: string } } })
      .assignment.job.id;

    const completed = await replyOf(
      call('POST', `/jobs/${firstJobId}/complete`, {
        token: CELL_TOKEN,
        body: {
          cellId: 'cell-1',
          durationMs: 4200,
          runner: 'claude',
          model: 'claude-sonnet-4-6',
          session: {
            id: 'sess-1',
            url: 'https://claude.ai/code/session_01abc',
            command: 'claude --resume sess-1',
          },
          costUsd: 0.14,
          usage: {
            inputTokens: 100,
            outputTokens: 50,
            cacheReadTokens: 20,
            cacheWriteTokens: 0,
          },
          outcome: { kind: 'passed', summary: 'built' },
        },
      }),
    );

    expect(completed.body).toMatchObject({
      code: 200,
      job: {
        runner: 'claude',
        model: 'claude-sonnet-4-6',
        session: {
          id: 'sess-1',
          url: 'https://claude.ai/code/session_01abc',
          command: 'claude --resume sess-1',
        },
        costUsd: 0.14,
        usage: {
          inputTokens: 100,
          outputTokens: 50,
          cacheReadTokens: 20,
          cacheWriteTokens: 0,
        },
      },
    });

    const next = await replyOf(
      call('POST', '/cells/claims', {
        token: CELL_TOKEN,
        body: { cellId: 'cell-1' },
      }),
    );
    expect(next.body).toMatchObject({
      code: 200,
      assignment: {
        jobs: [
          expect.objectContaining({
            id: firstJobId,
            runner: 'claude',
            costUsd: 0.14,
            session: {
              id: 'sess-1',
              url: 'https://claude.ai/code/session_01abc',
              command: 'claude --resume sess-1',
            },
          }),
          expect.objectContaining({ status: 'running' }),
        ],
      },
    });
  });

  it('streams events as they happen', async () => {
    const { call } = createTestApp();
    const stop = new AbortController();
    const stream = await call('GET', '/events', { signal: stop.signal });
    const reader = stream.body!.getReader();
    const next = async () =>
      new TextDecoder().decode((await reader.read()).value);
    const greeting = await next();

    await call('POST', '/orders/import', { body: { orders: [ORDER] } });
    const event = await next();
    stop.abort();

    expect(greeting).toBe(': connected\n\n');
    expect(event).toMatch(/^event: order\ndata: \{.*"add-login".*\}\n\n$/);
  });
});

describe('runner quota and order cost gates', () => {
  it('keeps a claim back when the station runner is under its minimum usage', async () => {
    const { call } = createTestApp();
    await call('POST', '/orders/import', { body: { orders: [ORDER] } });

    const reply = await claimWith(call, [
      { runner: 'claude', remainingPct: 4, resetsAt: '2026-12-04T18:00:00Z' },
    ]);

    expect(reply.body).toEqual({
      code: 200,
      assignment: null,
      blockedReason: 'insufficient_usage',
    });
    expect(await detailOf(call)).toMatchObject({
      order: { status: 'queued' },
      jobs: [],
    });
  });

  it('claims when the station runner is above its minimum usage', async () => {
    const { call } = createTestApp();
    await call('POST', '/orders/import', { body: { orders: [ORDER] } });

    const reply = await claimWith(call, [
      { runner: 'claude', remainingPct: 25, resetsAt: null },
    ]);

    expect(reply.body).toMatchObject({
      assignment: { job: { stationId: 'build' } },
    });
  });

  it('claims when the station runner reports no quota', async () => {
    const { call } = createTestApp();
    await call('POST', '/orders/import', { body: { orders: [ORDER] } });

    const reply = await claimWith(call, []);

    expect(reply.body).toMatchObject({
      assignment: { job: { stationId: 'build' } },
    });
  });

  it('claims when only another runner is under its minimum usage', async () => {
    const { call } = createTestApp();
    await call('POST', '/orders/import', { body: { orders: [ORDER] } });

    const reply = await claimWith(call, [
      { runner: 'codex', remainingPct: 0, resetsAt: null },
    ]);

    expect(reply.body).toMatchObject({
      assignment: { job: { stationId: 'build' } },
    });
  });

  it('claims the same order once the runner usage recovers', async () => {
    const { call } = createTestApp();
    await call('POST', '/orders/import', { body: { orders: [ORDER] } });
    await claimWith(call, [
      { runner: 'claude', remainingPct: 0, resetsAt: null },
    ]);

    const retry = await claimWith(call, [
      { runner: 'claude', remainingPct: 80, resetsAt: null },
    ]);

    expect(retry.body).toMatchObject({
      assignment: { order: { slug: 'add-login' }, job: { stationId: 'build' } },
    });
  });

  it('stops agent jobs once the order cost reaches its cap', async () => {
    const { call } = createTestApp(CAPPED);
    await call('POST', '/orders/import', { body: { orders: [ORDER] } });
    await finishWithCost(call, jobIdOf(await claim(call)), 1.2, {
      kind: 'passed',
      summary: 'built',
    });
    await completeClaimed(call, GATE_OUTCOME);

    const blocked = await claim(call);
    const incidents = await replyOf(call('GET', '/incidents'));

    expect(blocked.body).toEqual({ code: 200, assignment: null });
    expect(incidents.body).toMatchObject({
      items: [{ reason: 'budget_exceeded', triageOwner: 'supervisor' }],
    });
    expect((await detailOf(call)).order.status).toBe('running');
  });

  it('escalates a capped order and leaves it blocked, not running', async () => {
    const { call } = createTestApp(CAPPED);
    await call('POST', '/orders/import', { body: { orders: [ORDER] } });
    await finishWithCost(call, jobIdOf(await claim(call)), 1.2, {
      kind: 'passed',
      summary: 'built',
    });
    await completeClaimed(call, GATE_OUTCOME);
    await claim(call);

    const escalation = await claim(call);
    await finish(call, jobIdOf(escalation), {
      kind: 'escalated',
      issueUrl: null,
      draftPrUrl: null,
      warning: null,
    });

    expect(escalation.body).toMatchObject({
      assignment: { job: { stationId: 'escalate' } },
    });
    expect(await detailOf(call)).toMatchObject({
      order: { status: 'blocked' },
      jobs: [
        { stationId: 'build' },
        { stationId: 'quality-gate' },
        { stationId: 'escalate' },
      ],
    });
    expect((await replyOf(call('GET', '/incidents'))).body).toMatchObject({
      items: [{ reason: 'budget_exceeded' }],
    });
  });

  it('does not cap an order whose job cost is unknown', async () => {
    const { call } = createTestApp(CAPPED);
    await call('POST', '/orders/import', { body: { orders: [ORDER] } });
    await finishWithCost(call, jobIdOf(await claim(call)), undefined, {
      kind: 'passed',
      summary: 'built',
    });
    await completeClaimed(call, GATE_OUTCOME);

    const audit = await claim(call);

    expect(audit.body).toMatchObject({
      assignment: { job: { stationId: 'audit' } },
    });
  });

  it('never caps an order when no cost cap is set', async () => {
    const { call } = createTestApp();
    await call('POST', '/orders/import', { body: { orders: [ORDER] } });
    await finishWithCost(call, jobIdOf(await claim(call)), 50, {
      kind: 'passed',
      summary: 'built',
    });
    await completeClaimed(call, GATE_OUTCOME);

    const audit = await claim(call);

    expect(audit.body).toMatchObject({
      assignment: { job: { stationId: 'audit' } },
    });
  });
});
