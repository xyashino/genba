import { afterEach, describe, expect, it, vi } from 'vitest';
import type { JobAssignment } from '@repo/contracts/jobs.contract';
import type { FsPort, LockPort } from '@repo/host/ports/fs.port';
import { parseLine } from '@repo/line/line';
import type { LineDefinition } from '@repo/line/line';
import { parseRepoManifest } from '@repo/line/manifest';
import type { RepoManifest } from '@repo/line/manifest';
import { DELIVER_STATION, MECHANIC_STATION } from '@repo/line/stations';
import type {
  RunHandle,
  RunnerCatalogPort,
  RunnerPort,
} from '@repo/runners/runner.port';
import type { ForgePort } from '../ports/forge.port.ts';
import type { GitPort } from '../ports/git.port.ts';
import type { LoopbackApiPort } from '../ports/loopback-api.port.ts';
import type {
  OperatorEndpointPort,
  OperatorHandler,
} from '../ports/operator.port.ts';
import {
  MAX_WARM_RETRIES,
  loadLine,
  loadManifest,
} from '../runtime/context.ts';
import type {
  JobContext,
  WarmSession,
  WarmSessionHolder,
  Workspace,
} from '../runtime/context.ts';
import { runCellLoop } from '../runtime/loop.ts';
import { runAgent } from '../runtime/station-operator.ts';
import { runDeliverStation } from '../runtime/station-deliver.ts';
import { runMechanicStation } from '../runtime/station-mechanic.ts';

vi.mock('../builtin/registry.ts', () => ({ BUILTIN_ROLES: {} }));

vi.mock('../runtime/station-deliver.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../runtime/station-deliver.ts')>()),
  runDeliverStation: vi.fn(),
  runEscalation: vi.fn(),
}));

vi.mock('../runtime/station-mechanic.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../runtime/station-mechanic.ts')>()),
  runMechanicStation: vi.fn(),
}));

vi.mock('../runtime/worktree.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../runtime/worktree.ts')>()),
  ensureWorktree: vi.fn(async () => ({
    path: '/repo/.worktrees/add-login',
    branch: 'feat/add-login',
    baseBranch: 'main',
    baseSha: 'abc123',
  })),
  runWorktreeHook: vi.fn(async () => null),
}));

vi.mock('../runtime/context.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../runtime/context.ts')>()),
  loadManifest: vi.fn(),
  loadLine: vi.fn(),
}));

const NOW = '2026-12-20T10:00:00.000Z';
const REPO = '/repo';
const ROLE_TEXT = `---
id: builder
stage: runtime
rules: []
skills: []
input:
  order: string
  feedback: string
  operatorCommand: string
outputs: {}
guards:
  preserveCommits: true
---
# Builder
{{order}}
{{feedback}}
{{operatorCommand}}
`;

const workspace: Workspace = {
  path: '/repo/.worktrees/add-login',
  branch: 'feat/add-login',
  baseBranch: 'main',
  baseSha: 'abc123',
};

const unused = (): never => {
  throw new Error('not used in this test');
};

const manifest: RepoManifest = parseRepoManifest({
  project: 'genba',
  herdr: 'core',
  memory: { enabled: false, dir: '.genba/memory', autoUpdate: false },
});

const line: LineDefinition = parseLine(
  JSON.stringify({
    name: 'standard',
    description: 'Standard line',
    operators: {
      builder: {
        runner: 'claude',
        model: 'sonnet',
        profile: 'builder',
        permission: 'write',
        timeout: '1m',
      },
    },
    stations: [
      { id: 'build', kind: 'operator', operator: 'builder', inputs: [] },
      { id: 'review', kind: 'operator', operator: 'builder', inputs: [] },
      { id: 'check', kind: 'inspection', exec: ['bun test'], timeout: '1m' },
    ],
    deliver: { report: 'build.report', requireAdr: false },
  }),
);

const assignmentOf = (
  stationId: string,
  feedback: string | null = null,
  orderId = 'order-1',
  attempt = 1,
): JobAssignment => ({
  job: {
    id: `job-${orderId}-${stationId}-${attempt}`,
    orderId,
    stepId: `step-${stationId}`,
    cellId: 'cell-1',
    stationId,
    attempt,
    status: 'claimed',
    runner: null,
    model: null,
    tier: null,
    durationMs: null,
    session: null,
    costUsd: null,
    usage: null,
    startedAt: NOW,
    finishedAt: null,
  },
  order: {
    id: orderId,
    slug: 'add-login',
    title: 'Add login',
    body: 'Build login',
    line: 'standard',
    priority: 'medium',
    type: null,
    status: 'running',
    parentSlug: null,
    planId: null,
    prUrl: null,
    prNumber: null,
    prOutcome: null,
    createdAt: NOW,
    updatedAt: NOW,
    startedAt: NOW,
    deliveredAt: null,
    mergedAt: null,
  },
  steps: [],
  jobs: [],
  parentBranch: null,
  freshWorktree: false,
  feedback,
  incident: null,
});

const makeFs = (): FsPort => {
  const files = new Map<string, string>([
    ['/repo/.genba/roles/builder.md', ROLE_TEXT],
  ]);
  return {
    exists: async (path: string) => files.has(path),
    readText: async (path: string) => {
      const value = files.get(path);
      if (value === undefined) throw new Error(`missing ${path}`);
      return value;
    },
    writeText: async (path: string, text: string) => {
      files.set(path, text);
    },
    appendText: async (path: string, text: string) => {
      files.set(path, (files.get(path) ?? '') + text);
    },
    remove: async (path: string) => {
      files.delete(path);
    },
    removeDir: async () => undefined,
    list: async () => [],
    filesAt: async () => [],
    readStdin: async () => '',
  };
};

const makeGit = (): GitPort => ({
  currentBranch: async () => 'feat/add-login',
  isClean: async () => true,
  status: async () => '',
  headSha: async () => 'headsha',
  hasCommit: async () => true,
  remoteUrl: async () => null,
  hasRemoteBranch: async () => false,
  hasAuthorIdentity: async () => true,
  worktreeAdd: unused,
  worktreeRemove: unused,
  deleteBranch: unused,
  excludeLocally: async () => undefined,
  commit: unused,
  removeTracked: unused,
  push: unused,
  resetHard: unused,
  discardChanges: unused,
  baseRef: unused,
  mergeBase: unused,
  mergeBaseOf: unused,
  patchBetween: unused,
  statBetween: unused,
  changedPaths: async () => [],
  addedPaths: async () => [],
  diffSince: async () => '',
  commitCountSince: async () => 0,
  commitsSince: async () => [],
  commitAll: async () => undefined,
  branchHead: unused,
  worktreeAttach: unused,
  fetch: unused,
  rebase: unused,
  rebaseAbort: unused,
  isRebaseInProgress: async () => false,
  aheadBehind: unused,
});

const makeCatalog = (): RunnerCatalogPort => ({
  names: () => ['claude'],
  isInstalled: async () => true,
  runtimes: async () => [],
  models: async () => ({ supported: false, models: [] }),
  supportsMode: () => true,
  restrictsReadMode: () => true,
  authEnv: () => [],
  commandLine: () => ({ command: 'claude', args: [] }),
  interactiveLaunch: () => undefined,
  parseOutput: () => undefined,
});

const makeOperator = (
  handlers: { current?: OperatorHandler },
  closeCalls: string[],
): OperatorEndpointPort => ({
  open: async (handler) => {
    handlers.current = handler;
    return {
      url: 'http://127.0.0.1:4000',
      token: 'tok',
      env: { GENBA_OPERATOR_URL: 'http://127.0.0.1:4000' },
    };
  },
  close: async () => {
    closeCalls.push('close');
  },
});

const makeHolder = (
  runner: RunnerPort,
  initial?: WarmSession,
): WarmSessionHolder => {
  let current = initial;
  return {
    get: () => current,
    set: (session) => {
      current = session;
    },
    teardown: async () => {
      if (current === undefined) return;
      const session = current;
      current = undefined;
      await runner.abort(session.handle);
      await session.closeEndpoint();
    },
  };
};

const makeLock = (): LockPort => ({
  withLock: async (_dataDir, _signal, work) => work(),
});

const makeAgentContext = (
  overrides: Partial<JobContext> & {
    runner: RunnerPort;
    operator: OperatorEndpointPort;
    warmSession: WarmSessionHolder;
    assignment: JobAssignment;
  },
): JobContext => ({
  cellId: 'cell-1',
  repoRoot: REPO,
  selfCommand: ['genba'],
  git: makeGit(),
  fs: makeFs(),
  catalog: makeCatalog(),
  rootLock: makeLock(),
  forgeOf: () => ({}) as ForgePort,
  note: async () => undefined,
  trackRunner: async () => undefined,
  signal: new AbortController().signal,
  manifest,
  line,
  ...overrides,
});

const triggerDone = (handlers: { current?: OperatorHandler }): void => {
  queueMicrotask(() => {
    void handlers.current?.({ verb: 'done', summary: 'fixed' });
  });
};

describe('warm retry', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it('reuses the live handle via send on retry without starting a second process', async () => {
    vi.useFakeTimers();
    const starts: string[] = [];
    const sends: string[] = [];
    const aborts: string[] = [];
    const handlers: { current?: OperatorHandler } = {};
    const closes: string[] = [];
    const runner: RunnerPort = {
      start: async () => {
        const id = `hc-${starts.length + 1}`;
        starts.push(id);
        return { id, pid: 100 };
      },
      abort: async (handle) => {
        aborts.push(handle.id);
        return true;
      },
      wait: () => new Promise(() => undefined),
      send: async (handle, text) => {
        sends.push(`${handle.id}:${text}`);
        return true;
      },
      interrupt: async () => true,
    };
    const holder = makeHolder(runner);
    const agent = {
      runner: 'claude',
      model: 'sonnet',
      profile: 'builder',
      permission: 'write' as const,
      timeoutMs: 60_000,
    };
    const task = {
      workspace,
      stationId: 'build',
      agent,
      inputs: { order: 'build login', feedback: '' },
      stationInputs: [],
      verbs: ['done'],
      accept: () => ({ kind: 'passed' as const, summary: 'ok' }),
    };

    const first = runAgent(
      makeAgentContext({
        runner,
        operator: makeOperator(handlers, closes),
        warmSession: holder,
        assignment: assignmentOf('build', null, 'order-1', 1),
      }),
      task,
    );
    await vi.waitFor(() => expect(handlers.current).toBeDefined());
    triggerDone(handlers);
    await vi.advanceTimersByTimeAsync(10_000);
    const firstResult = await first;

    const second = runAgent(
      makeAgentContext({
        runner,
        operator: makeOperator(handlers, closes),
        warmSession: holder,
        assignment: assignmentOf('build', 'fix lint error', 'order-1', 2),
      }),
      task,
    );
    await vi.waitFor(() => expect(sends).toHaveLength(1));
    triggerDone(handlers);
    await vi.advanceTimersByTimeAsync(10_000);
    const secondResult = await second;

    expect(firstResult.outcome.kind).toBe('passed');
    expect(secondResult.outcome.kind).toBe('passed');
    expect(starts).toEqual(['hc-1']);
    expect(sends[0]).toContain('hc-1:Retry feedback');
    expect(sends[0]).toContain('fix lint error');
    expect(aborts).toEqual([]);
    expect(holder.get()?.warmRetriesUsed).toBe(1);
  });

  it('falls back to cold abort and start when send returns false', async () => {
    vi.useFakeTimers();
    const starts: string[] = [];
    const aborts: string[] = [];
    const handlers: { current?: OperatorHandler } = {};
    const closes: string[] = [];
    const runner: RunnerPort = {
      start: async () => {
        const id = `hc-${starts.length + 1}`;
        starts.push(id);
        return { id, pid: 100 };
      },
      abort: async (handle) => {
        aborts.push(handle.id);
        return true;
      },
      wait: () => new Promise(() => undefined),
      send: async () => false,
    };
    const holder = makeHolder(runner, {
      handle: { id: 'hc-1', pid: 100 },
      orderId: 'order-1',
      stationId: 'build',
      runner: 'claude',
      model: 'sonnet',
      profile: 'builder',
      permission: 'write',
      command: 'claude',
      warmRetriesUsed: 0,
      setHandler: (next) => {
        handlers.current = next;
      },
      setStatusHandler: () => undefined,
      closeEndpoint: async () => {
        closes.push('close-1');
      },
    });

    const retry = runAgent(
      makeAgentContext({
        runner,
        operator: makeOperator(handlers, closes),
        warmSession: holder,
        assignment: assignmentOf('build', 'fix type error', 'order-1', 2),
      }),
      {
        workspace,
        stationId: 'build',
        agent: {
          runner: 'claude',
          model: 'sonnet',
          profile: 'builder',
          permission: 'write',
          timeoutMs: 60_000,
        },
        inputs: { order: 'build login', feedback: 'fix type error' },
        stationInputs: [],
        verbs: ['done'],
        accept: () => ({ kind: 'passed', summary: 'ok' }),
      },
    );
    await vi.waitFor(() => expect(starts).toEqual(['hc-1']));
    triggerDone(handlers);
    await vi.advanceTimersByTimeAsync(10_000);
    await retry;

    expect(aborts).toEqual(['hc-1']);
    expect(closes).toEqual(['close-1']);
    expect(starts).toEqual(['hc-1']);
  });

  it('falls back to cold retry after MAX_WARM_RETRIES is reached', async () => {
    vi.useFakeTimers();
    const starts: string[] = [];
    const aborts: string[] = [];
    const sends: string[] = [];
    const handlers: { current?: OperatorHandler } = {};
    const closes: string[] = [];
    const runner: RunnerPort = {
      start: async () => {
        const id = `hc-${starts.length + 1}`;
        starts.push(id);
        return { id, pid: 100 };
      },
      abort: async (handle) => {
        aborts.push(handle.id);
        return true;
      },
      wait: () => new Promise(() => undefined),
      send: async (handle) => {
        sends.push(handle.id);
        return true;
      },
    };
    const holder = makeHolder(runner, {
      handle: { id: 'hc-1', pid: 100 },
      orderId: 'order-1',
      stationId: 'build',
      runner: 'claude',
      model: 'sonnet',
      profile: 'builder',
      permission: 'write',
      command: 'claude',
      warmRetriesUsed: MAX_WARM_RETRIES,
      setHandler: (next) => {
        handlers.current = next;
      },
      setStatusHandler: () => undefined,
      closeEndpoint: async () => {
        closes.push('close-1');
      },
    });

    const retry = runAgent(
      makeAgentContext({
        runner,
        operator: makeOperator(handlers, closes),
        warmSession: holder,
        assignment: assignmentOf('build', 'still failing', 'order-1', 4),
      }),
      {
        workspace,
        stationId: 'build',
        agent: {
          runner: 'claude',
          model: 'sonnet',
          profile: 'builder',
          permission: 'write',
          timeoutMs: 60_000,
        },
        inputs: { order: 'build login', feedback: 'still failing' },
        stationInputs: [],
        verbs: ['done'],
        accept: () => ({ kind: 'passed', summary: 'ok' }),
      },
    );
    await vi.waitFor(() => expect(starts).toEqual(['hc-1']));
    triggerDone(handlers);
    await vi.advanceTimersByTimeAsync(10_000);
    await retry;

    expect(sends).toEqual([]);
    expect(aborts).toEqual(['hc-1']);
    expect(starts).toEqual(['hc-1']);
  });

  it('tears down warm session before moving to mechanic or deliver', async () => {
    vi.mocked(loadManifest).mockResolvedValue(manifest);
    vi.mocked(loadLine).mockResolvedValue(line);
    const events: string[] = [];
    vi.mocked(runMechanicStation).mockImplementation(async () => {
      events.push('mechanic');
      return {
        outcome: {
          kind: 'resolved',
          resolution: 'retry_step',
          diagnosis: 'fixed',
        },
      };
    });
    vi.mocked(runDeliverStation).mockImplementation(async () => {
      events.push('deliver');
      return { outcome: { kind: 'passed', summary: 'delivered' } };
    });

    const controller = new AbortController();
    const queue: Array<JobAssignment | null> = [
      assignmentOf(MECHANIC_STATION),
      assignmentOf(DELIVER_STATION),
    ];
    const runner: RunnerPort = {
      start: async () => ({ id: 'hc-1', pid: 100 }),
      abort: async (handle: RunHandle) => {
        events.push(`abort:${handle.id}`);
        return true;
      },
      wait: () => new Promise(() => undefined),
      send: async () => true,
    };
    const seed = (id: string): WarmSession => ({
      handle: { id, pid: 100 },
      orderId: 'order-1',
      stationId: 'build',
      runner: 'claude',
      model: 'sonnet',
      profile: 'builder',
      permission: 'write',
      command: 'claude',
      warmRetriesUsed: 0,
      setHandler: () => undefined,
      setStatusHandler: () => undefined,
      closeEndpoint: async () => {
        events.push(`close:${id}`);
      },
    });
    const holder = makeHolder(runner, seed('hc-1'));
    const api: LoopbackApiPort = {
      events: async function* () {
        yield* [];
      },
      request: async (_method, path) => {
        if (path === '/cells/claims') {
          const next = queue.shift() ?? null;
          if (next === null) {
            controller.abort();
            return { code: 200, assignment: null };
          }
          if (next.job.stationId === DELIVER_STATION) {
            holder.set(seed('hc-2'));
          }
          return { code: 200, assignment: next };
        }
        return { code: 200 };
      },
    };

    await runCellLoop({
      cellId: 'cell-1',
      repoRoot: REPO,
      selfCommand: ['genba'],
      git: makeGit(),
      fs: makeFs(),
      runner,
      catalog: makeCatalog(),
      operator: makeOperator({}, []),
      rootLock: makeLock(),
      forgeOf: () => ({}) as ForgePort,
      trackRunner: async () => undefined,
      signal: controller.signal,
      api,
      clock: { now: () => Date.parse(NOW), sleep: async () => undefined },
      log: () => undefined,
      warmSession: holder,
    });

    expect(events).toEqual([
      'abort:hc-1',
      'close:hc-1',
      'mechanic',
      'abort:hc-2',
      'close:hc-2',
      'deliver',
    ]);
  });

  it('skips interrupt and sends with --if idle when warm session is idle', async () => {
    vi.useFakeTimers();
    const calls: string[] = [];
    const handlers: { current?: OperatorHandler } = {};
    const closes: string[] = [];
    const runner: RunnerPort = {
      start: async () => {
        calls.push('start');
        return { id: 'hc-2', pid: 200 };
      },
      abort: async () => true,
      wait: () => new Promise(() => undefined),
      interrupt: async () => {
        calls.push('interrupt');
        return true;
      },
      send: async (handle, _text, options) => {
        calls.push(`send:${handle.id}:${options?.ifStatus ?? 'plain'}`);
        return true;
      },
    };
    const holder = makeHolder(runner, {
      handle: { id: 'hc-1', pid: 100 },
      orderId: 'order-1',
      stationId: 'build',
      runner: 'claude',
      model: 'sonnet',
      profile: 'builder',
      permission: 'write',
      command: 'claude',
      warmRetriesUsed: 0,
      lastStatus: 'idle',
      setHandler: (next) => {
        handlers.current = next;
      },
      setStatusHandler: () => undefined,
      closeEndpoint: async () => {
        closes.push('close-1');
      },
    });

    const retry = runAgent(
      makeAgentContext({
        runner,
        operator: makeOperator(handlers, closes),
        warmSession: holder,
        assignment: assignmentOf('build', 'fix lint', 'order-1', 2),
      }),
      {
        workspace,
        stationId: 'build',
        agent: {
          runner: 'claude',
          model: 'sonnet',
          profile: 'builder',
          permission: 'write',
          timeoutMs: 60_000,
        },
        inputs: { order: 'build login', feedback: 'fix lint' },
        stationInputs: [],
        verbs: ['done'],
        accept: () => ({ kind: 'passed', summary: 'ok' }),
      },
    );
    await vi.waitFor(() => expect(calls).toEqual(['send:hc-1:idle']));
    triggerDone(handlers);
    await vi.advanceTimersByTimeAsync(10_000);
    expect((await retry).outcome.kind).toBe('passed');
    expect(calls).toEqual(['send:hc-1:idle']);
  });

  it('falls back to interrupt and plain send when conditional idle send is rejected', async () => {
    vi.useFakeTimers();
    const calls: string[] = [];
    const handlers: { current?: OperatorHandler } = {};
    const closes: string[] = [];
    const runner: RunnerPort = {
      start: async () => {
        calls.push('start');
        return { id: 'hc-2', pid: 200 };
      },
      abort: async () => true,
      wait: () => new Promise(() => undefined),
      interrupt: async () => {
        calls.push('interrupt');
        return true;
      },
      send: async (handle, _text, options) => {
        calls.push(`send:${handle.id}:${options?.ifStatus ?? 'plain'}`);
        return options?.ifStatus !== 'idle';
      },
    };
    const holder = makeHolder(runner, {
      handle: { id: 'hc-1', pid: 100 },
      orderId: 'order-1',
      stationId: 'build',
      runner: 'claude',
      model: 'sonnet',
      profile: 'builder',
      permission: 'write',
      command: 'claude',
      warmRetriesUsed: 0,
      lastStatus: 'idle',
      setHandler: (next) => {
        handlers.current = next;
      },
      setStatusHandler: () => undefined,
      closeEndpoint: async () => {
        closes.push('close-1');
      },
    });

    const retry = runAgent(
      makeAgentContext({
        runner,
        operator: makeOperator(handlers, closes),
        warmSession: holder,
        assignment: assignmentOf('build', 'fix lint', 'order-1', 2),
      }),
      {
        workspace,
        stationId: 'build',
        agent: {
          runner: 'claude',
          model: 'sonnet',
          profile: 'builder',
          permission: 'write',
          timeoutMs: 60_000,
        },
        inputs: { order: 'build login', feedback: 'fix lint' },
        stationInputs: [],
        verbs: ['done'],
        accept: () => ({ kind: 'passed', summary: 'ok' }),
      },
    );
    await vi.waitFor(() =>
      expect(calls).toEqual(['send:hc-1:idle', 'interrupt', 'send:hc-1:plain']),
    );
    triggerDone(handlers);
    await vi.advanceTimersByTimeAsync(10_000);
    expect((await retry).outcome.kind).toBe('passed');
    expect(calls).toEqual(['send:hc-1:idle', 'interrupt', 'send:hc-1:plain']);
  });
});
