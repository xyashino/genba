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
    expect(event).toMatch(
      /^event: order\ndata: \{.*"add-login".*\}\nid: 1\n\n$/,
    );
  });

  it('replays missed events from ?since=<seq> and hands off to live without duplicates', async () => {
    const { call, events } = createTestApp();
    const at = '2026-11-27T10:00:00.000Z';
    events.publish({ type: 'order', at, order: 'first' });
    events.publish({ type: 'order', at, order: 'second' });
    events.publish({ type: 'order', at, order: 'third' });
    const stop = new AbortController();

    const stream = await call('GET', '/events?since=1', {
      signal: stop.signal,
    });
    const reader = stream.body!.getReader();
    const decoder = new TextDecoder();
    const readIds = async (target: number): Promise<string> => {
      let out = '';
      while ([...out.matchAll(/^id: \d+$/gm)].length < target) {
        const chunk = await reader.read();
        if (chunk.done) break;
        out += decoder.decode(chunk.value);
      }
      return out;
    };

    const replayed = await readIds(2);
    events.publish({ type: 'order', at, order: 'fourth' });
    const live = await readIds(1);
    stop.abort();

    const combined = `${replayed}${live}`;
    const ids = [...combined.matchAll(/^id: (\d+)$/gm)].map((m) => m[1]);
    expect(ids).toEqual(['2', '3', '4']);
    expect(combined).not.toContain('"first"');
    expect(combined).toContain('"second"');
    expect(combined).toContain('"third"');
    expect(combined).toContain('"fourth"');
  });

  it('replays from Last-Event-ID and lets a valid header override ?since=', async () => {
    const { call, events } = createTestApp();
    const at = '2026-11-27T10:00:00.000Z';
    events.publish({ type: 'order', at, order: 'first' });
    events.publish({ type: 'order', at, order: 'second' });
    events.publish({ type: 'order', at, order: 'third' });
    const stop = new AbortController();

    const stream = await call('GET', '/events?since=0', {
      headers: { 'Last-Event-ID': '2' },
      signal: stop.signal,
    });
    const reader = stream.body!.getReader();
    const chunk = new TextDecoder().decode((await reader.read()).value);
    stop.abort();

    const ids = [...chunk.matchAll(/^id: (\d+)$/gm)].map((m) => m[1]);
    expect(ids).toEqual(['3']);
    expect(chunk).toContain('"third"');
    expect(chunk).not.toContain('"first"');
    expect(chunk).not.toContain('"second"');
  });

  it('rejects invalid ?since= with 400 and ignores malformed Last-Event-ID', async () => {
    const { call } = createTestApp();

    const badQuery = await replyOf(call('GET', '/events?since=-1'));
    expect(badQuery.status).toBe(400);

    const badAlpha = await replyOf(call('GET', '/events?since=abc'));
    expect(badAlpha.status).toBe(400);

    const stop = new AbortController();
    const stream = await call('GET', '/events', {
      headers: { 'Last-Event-ID': 'not-a-seq' },
      signal: stop.signal,
    });
    const reader = stream.body!.getReader();
    const greeting = new TextDecoder().decode((await reader.read()).value);
    stop.abort();

    expect(stream.status).toBe(200);
    expect(greeting).toBe(': connected\n\n');
  });

  it('stacks a child order on the parent conventional branch when parent has a type', async () => {
    const { call } = createTestApp();
    await call('POST', '/orders/import', {
      body: {
        orders: [
          { ...ORDER, slug: 'fix-parent', type: 'fix' },
          child('add-child', 'fix-parent'),
        ],
      },
    });
    await runJobs(call, deliveredBy(11));

    const next = await claim(call);

    expect(next.body).toMatchObject({
      code: 200,
      assignment: {
        order: { slug: 'add-child', type: null },
        parentBranch: 'fix/fix-parent',
      },
    });
  });

  it('stacks a child order on genba/<parent> when parent has no type', async () => {
    const { call } = createTestApp();
    await call('POST', '/orders/import', {
      body: {
        orders: [
          { ...ORDER, slug: 'plain-parent' },
          child('plain-child', 'plain-parent'),
        ],
      },
    });
    await runJobs(call, deliveredBy(12));

    const next = await claim(call);

    expect(next.body).toMatchObject({
      code: 200,
      assignment: {
        order: { slug: 'plain-child', type: null },
        parentBranch: 'genba/plain-parent',
      },
    });
  });

  it('rejects an order import with an invalid type', async () => {
    const { call } = createTestApp();

    const imported = await replyOf(
      call('POST', '/orders/import', {
        body: { orders: [{ ...ORDER, type: 'feature' }] },
      }),
    );

    expect(imported.status).toBe(400);
  });

  it('returns zeroed stats for an empty database', async () => {
    const { call } = createTestApp();

    const reply = await replyOf(call('GET', '/stats'));

    expect(reply.status).toBe(200);
    expect(reply.body).toMatchObject({
      code: 200,
      filters: { line: null, since: null, sinceIso: null },
      totals: {
        orders: 0,
        jobs: 0,
        passedJobs: 0,
        failedJobs: 0,
        envErrorJobs: 0,
        retries: 0,
        durationMs: 0,
        costUsd: 0,
        missingCostJobs: 0,
        missingUsageJobs: 0,
      },
      byLine: [],
      byRunnerModel: [],
      topOrders: [],
    });
  });

  it('aggregates job metrics, retries, env_error, and filters on GET /stats', async () => {
    const { call } = createTestApp();
    await call('POST', '/orders/import', {
      body: {
        orders: [
          { ...ORDER, slug: 'fast-order', line: 'fast' },
          { ...ORDER, slug: 'std-order', line: 'standard' },
        ],
      },
    });

    const claim1 = await claim(call);
    const job1 = (claim1.body as { assignment: { job: { id: string } } })
      .assignment.job.id;
    await call('POST', `/jobs/${job1}/complete`, {
      token: CELL_TOKEN,
      body: {
        cellId: 'cell-1',
        durationMs: 1200,
        runner: 'claude',
        model: 'sonnet',
        costUsd: 0.4,
        usage: {
          inputTokens: 100,
          outputTokens: 50,
          cacheReadTokens: 10,
          cacheWriteTokens: 5,
        },
        outcome: { kind: 'failed', feedback: 'retry once' },
      },
    });

    const claim2 = await claim(call);
    const job2 = (claim2.body as { assignment: { job: { id: string } } })
      .assignment.job.id;
    await call('POST', `/jobs/${job2}/complete`, {
      token: CELL_TOKEN,
      body: {
        cellId: 'cell-1',
        durationMs: 2500,
        runner: 'claude',
        model: 'sonnet',
        outcome: { kind: 'passed', summary: 'built' },
      },
    });

    const claim3 = await claim(call);
    const job3 = (claim3.body as { assignment: { job: { id: string } } })
      .assignment.job.id;
    await call('POST', `/jobs/${job3}/complete`, {
      token: CELL_TOKEN,
      body: {
        cellId: 'cell-1',
        durationMs: 800,
        runner: 'codex',
        model: 'o3',
        costUsd: 0.2,
        outcome: { kind: 'env_error', detail: 'disk full' },
      },
    });

    const allStats = await replyOf(call('GET', '/stats'));
    expect(allStats.status).toBe(200);
    expect(allStats.body).toMatchObject({
      code: 200,
      totals: {
        orders: 2,
        jobs: 3,
        passedJobs: 1,
        failedJobs: 1,
        envErrorJobs: 1,
        retries: 1,
        durationMs: 4500,
        costUsd: 0.6,
        usage: {
          inputTokens: 100,
          outputTokens: 50,
          cacheReadTokens: 10,
          cacheWriteTokens: 5,
        },
        missingCostJobs: 1,
        missingUsageJobs: 2,
      },
    });

    const filtered = await replyOf(call('GET', '/stats?line=fast&since=1h'));
    expect(filtered.status).toBe(200);
    expect(filtered.body).toMatchObject({
      filters: { line: 'fast', since: '1h' },
      totals: {
        orders: 1,
        jobs: 3,
      },
    });
  });

  it('rejects an invalid since query on GET /stats', async () => {
    const { call } = createTestApp();

    const reply = await replyOf(call('GET', '/stats?since=not-a-date'));

    expect(reply.status).toBe(400);
  });

  it('rejects unauthenticated (401) and CLI-authenticated (403) POST /cells/events', async () => {
    const { call } = createTestApp();

    const cliReply = await replyOf(
      call('POST', '/cells/events', {
        body: { kind: 'status', state: 'working' },
      }),
    );
    const emptyReply = await replyOf(
      call('POST', '/cells/events', {
        token: '',
        body: { kind: 'status', state: 'working' },
      }),
    );

    expect(cliReply.status).toBe(403);
    expect(emptyReply.status).toBe(401);
  });

  it('persists cell agent events and replays them with monotonic seq on GET /events', async () => {
    const { call } = createTestApp();

    const first = await replyOf(
      call('POST', '/cells/events', {
        token: CELL_TOKEN,
        body: {
          orderId: 'add-login',
          stationId: 'build',
          kind: 'status',
          state: 'working',
          turn: 1,
          detail: 'editing auth',
        },
      }),
    );
    const second = await replyOf(
      call('POST', '/cells/events', {
        token: CELL_TOKEN,
        body: {
          orderId: 'add-login',
          stationId: 'build',
          kind: 'foreground',
          detail: 'vitest',
        },
      }),
    );
    expect(first).toEqual({ status: 200, body: { code: 200 } });
    expect(second).toEqual({ status: 200, body: { code: 200 } });

    const stop = new AbortController();
    const replay = await call('GET', '/events?since=0', {
      signal: stop.signal,
    });
    const reader = replay.body!.getReader();
    const decoder = new TextDecoder();
    let out = '';
    while ([...out.matchAll(/^id: \d+$/gm)].length < 2) {
      const chunk = await reader.read();
      if (chunk.done) break;
      out += decoder.decode(chunk.value);
    }
    stop.abort();

    const ids = [...out.matchAll(/^id: (\d+)$/gm)].map((m) => m[1]);
    expect(ids).toEqual(['1', '2']);
    expect(out).toContain('event: agent');
    expect(out).toContain('"order":"add-login"');
    expect(out).toContain('"station":"build"');
    expect(out).toContain('"status":"working"');
    expect(out).toContain('"detail":"status turn=1 editing auth"');
    expect(out).toContain('"detail":"foreground vitest"');

    const headerStop = new AbortController();
    const fromHeader = await call('GET', '/events', {
      headers: { 'Last-Event-ID': '1' },
      signal: headerStop.signal,
    });
    const headerReader = fromHeader.body!.getReader();
    const headerChunk = decoder.decode((await headerReader.read()).value);
    headerStop.abort();

    expect([...headerChunk.matchAll(/^id: (\d+)$/gm)].map((m) => m[1])).toEqual(
      ['2'],
    );
    expect(headerChunk).toContain('foreground vitest');
    expect(headerChunk).not.toContain('editing auth');
  });
});
