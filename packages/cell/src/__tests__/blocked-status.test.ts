import { afterEach, describe, expect, it, vi } from 'vitest';
import type { JobAssignment } from '@repo/contracts/jobs.contract';
import type { FsPort, LockPort } from '@repo/host/ports/fs.port';
import { parseLine } from '@repo/line/line';
import type { LineDefinition } from '@repo/line/line';
import { parseRepoManifest } from '@repo/line/manifest';
import type { RepoManifest } from '@repo/line/manifest';
import type {
  AgentStatusEvent,
  RunnerCatalogPort,
  RunnerPort,
} from '@repo/runners/runner.port';
import type { ForgePort } from '../ports/forge.port.ts';
import type { GitPort } from '../ports/git.port.ts';
import type {
  OperatorEndpointPort,
  OperatorHandler,
} from '../ports/operator.port.ts';
import type {
  JobContext,
  WarmSession,
  WarmSessionHolder,
  Workspace,
} from '../runtime/context.ts';
import {
  BLOCKED_DEBOUNCE_MS,
  IDLE_NUDGE_SETTLE_MS,
  runAgent,
} from '../runtime/station-operator.ts';

vi.mock('../builtin/registry.ts', () => ({ BUILTIN_ROLES: {} }));

const NOW = '2026-12-21T21:00:00.000Z';
const REPO = '/repo';
const FAKE_TOKEN = `ghp_${'a'.repeat(36)}`;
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
  path: '/repo/.worktrees/blocked-test',
  branch: 'feat/blocked-test',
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
    ],
    deliver: { report: 'build.report', requireAdr: false },
  }),
);

const assignmentOf = (
  feedback: string | null = null,
  attempt = 1,
): JobAssignment => ({
  job: {
    id: `job-build-${attempt}`,
    orderId: 'order-1',
    stepId: 'step-build',
    cellId: 'cell-1',
    stationId: 'build',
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
    id: 'order-1',
    slug: 'blocked-test',
    title: 'Blocked test',
    body: 'Verify blocked handling',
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

const makeFs = (): { fs: FsPort; files: Map<string, string> } => {
  const files = new Map<string, string>([
    ['/repo/.genba/roles/builder.md', ROLE_TEXT],
  ]);
  return {
    files,
    fs: {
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
    },
  };
};

const makeGit = (): GitPort => ({
  currentBranch: async () => 'feat/blocked-test',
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

const makeOperator = (handlers: {
  current?: OperatorHandler;
}): OperatorEndpointPort => ({
  open: async (handler) => {
    handlers.current = handler;
    return {
      url: 'http://127.0.0.1:4000',
      token: 'tok',
      env: { GENBA_OPERATOR_URL: 'http://127.0.0.1:4000' },
    };
  },
  close: async () => undefined,
});

const makeHolder = (runner: RunnerPort): WarmSessionHolder => {
  let current: WarmSession | undefined;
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

const makeTask = () => ({
  workspace,
  stationId: 'build',
  agent: {
    runner: 'claude',
    model: 'sonnet',
    profile: 'builder',
    permission: 'write' as const,
    timeoutMs: 60_000,
  },
  inputs: { order: 'test', feedback: '' },
  stationInputs: [],
  verbs: ['done'],
  accept: () => ({ kind: 'passed' as const, summary: 'ok' }),
});

const makeContext = (
  overrides: Partial<JobContext> & {
    fs: FsPort;
    runner: RunnerPort;
    operator: OperatorEndpointPort;
  },
): JobContext => ({
  cellId: 'cell-1',
  repoRoot: REPO,
  selfCommand: ['genba'],
  git: makeGit(),
  catalog: makeCatalog(),
  rootLock: makeLock(),
  forgeOf: () => ({}) as ForgePort,
  note: async () => undefined,
  trackRunner: async () => undefined,
  signal: new AbortController().signal,
  manifest,
  line,
  assignment: assignmentOf(),
  ...overrides,
});

describe('blocked agent status handling', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('aborts with env_error and redacted screen tail when blocked at turn 0', async () => {
    vi.useFakeTimers();
    const { fs, files } = makeFs();
    const notes: Array<[string, string | undefined]> = [];
    const aborts: string[] = [];
    let emitStatus: ((event: AgentStatusEvent) => void) | undefined;
    let logPath = '';
    const runner: RunnerPort = {
      start: async (spec) => {
        emitStatus = spec.onStatus;
        logPath = spec.logPath;
        return { id: 'hc-1', pid: 101 };
      },
      abort: async (handle) => {
        aborts.push(handle.id);
        files.set(logPath, `Trust this folder?\nToken: ${FAKE_TOKEN}`);
        return true;
      },
      wait: () => new Promise(() => undefined),
    };

    const run = runAgent(
      makeContext({
        fs,
        runner,
        operator: makeOperator({}),
        note: async (action, detail) => {
          notes.push([action, detail]);
        },
      }),
      makeTask(),
    );
    await vi.waitFor(() => expect(emitStatus).toBeDefined());
    emitStatus?.({ status: 'blocked', turn: 0, msg: `login ${FAKE_TOKEN}` });
    await vi.advanceTimersByTimeAsync(BLOCKED_DEBOUNCE_MS);
    const result = await run;

    expect(aborts).toEqual(['hc-1']);
    expect(result.outcome.kind).toBe('env_error');
    if (result.outcome.kind === 'env_error') {
      expect(result.outcome.detail).toContain('agent blocked at startup');
      expect(result.outcome.detail).toContain('Trust this folder?');
      expect(result.outcome.detail).not.toContain(FAKE_TOKEN);
    }
    expect(notes).toContainEqual([
      'agent status',
      expect.stringContaining('blocked turn=0 login [redacted GitHub token]'),
    ]);
  });

  it('aborts with blocked outcome and screen tail when blocked after turn 0', async () => {
    vi.useFakeTimers();
    const { fs, files } = makeFs();
    const aborts: string[] = [];
    let emitStatus: ((event: AgentStatusEvent) => void) | undefined;
    let logPath = '';
    const runner: RunnerPort = {
      start: async (spec) => {
        emitStatus = spec.onStatus;
        logPath = spec.logPath;
        return { id: 'hc-1', pid: 101 };
      },
      abort: async (handle) => {
        aborts.push(handle.id);
        files.set(logPath, 'Allow rm -rf? [y/n]');
        return true;
      },
      wait: () => new Promise(() => undefined),
      send: async () => true,
    };

    const run = runAgent(
      makeContext({
        fs,
        runner,
        operator: makeOperator({}),
        warmSession: makeHolder(runner),
      }),
      makeTask(),
    );
    await vi.waitFor(() => expect(emitStatus).toBeDefined());
    emitStatus?.({ status: 'blocked', turn: 2, msg: 'needs confirmation' });
    await vi.advanceTimersByTimeAsync(BLOCKED_DEBOUNCE_MS);
    const result = await run;

    expect(aborts).toEqual(['hc-1']);
    expect(result.outcome.kind).toBe('blocked');
    if (result.outcome.kind === 'blocked') {
      expect(result.outcome.reason).toContain('agent blocked on turn 2');
      expect(result.outcome.reason).toContain('needs confirmation');
      expect(result.outcome.reason).toContain('Allow rm -rf? [y/n]');
    }
  });

  it('cancels blocked abort when agent recovers to working within debounce', async () => {
    vi.useFakeTimers();
    const { fs } = makeFs();
    const aborts: string[] = [];
    const handlers: { current?: OperatorHandler } = {};
    let emitStatus: ((event: AgentStatusEvent) => void) | undefined;
    const runner: RunnerPort = {
      start: async (spec) => {
        emitStatus = spec.onStatus;
        return { id: 'hc-1', pid: 101 };
      },
      abort: async (handle) => {
        aborts.push(handle.id);
        return true;
      },
      wait: () => new Promise(() => undefined),
    };

    const run = runAgent(
      makeContext({
        fs,
        runner,
        operator: makeOperator(handlers),
      }),
      makeTask(),
    );
    await vi.waitFor(() => expect(emitStatus).toBeDefined());
    emitStatus?.({ status: 'blocked', turn: 1 });
    await vi.advanceTimersByTimeAsync(BLOCKED_DEBOUNCE_MS - 500);
    emitStatus?.({ status: 'working', turn: 1 });
    await vi.advanceTimersByTimeAsync(BLOCKED_DEBOUNCE_MS + 1_000);
    expect(aborts).toEqual([]);

    queueMicrotask(() => {
      void handlers.current?.({ verb: 'done', summary: 'ok' });
    });
    await vi.advanceTimersByTimeAsync(10_000);
    const result = await run;

    expect(result.outcome.kind).toBe('passed');
    expect(aborts).toEqual(['hc-1']);
  });

  it('rebinds status handler across warm retry attempts', async () => {
    vi.useFakeTimers();
    const { fs, files } = makeFs();
    const handlers: { current?: OperatorHandler } = {};
    const notes: Array<[string, string | undefined]> = [];
    let emitStatus: ((event: AgentStatusEvent) => void) | undefined;
    let logPath = '';
    const runner: RunnerPort = {
      start: async (spec) => {
        emitStatus = spec.onStatus;
        logPath = spec.logPath;
        return { id: 'hc-1', pid: 101 };
      },
      abort: async () => {
        files.set(logPath, 'warm retry prompt');
        return true;
      },
      wait: () => new Promise(() => undefined),
      send: async () => true,
      interrupt: async () => true,
    };
    const holder = makeHolder(runner);

    const first = runAgent(
      makeContext({
        fs,
        runner,
        operator: makeOperator(handlers),
        warmSession: holder,
        assignment: assignmentOf(null, 1),
      }),
      makeTask(),
    );
    await vi.waitFor(() => expect(handlers.current).toBeDefined());
    queueMicrotask(() => {
      void handlers.current?.({ verb: 'done', summary: 'first' });
    });
    await vi.advanceTimersByTimeAsync(10_000);
    expect((await first).outcome.kind).toBe('passed');

    const second = runAgent(
      makeContext({
        fs,
        runner,
        operator: makeOperator(handlers),
        warmSession: holder,
        assignment: assignmentOf('fix lint', 2),
        note: async (action, detail) => {
          notes.push([action, detail]);
        },
      }),
      makeTask(),
    );
    await vi.waitFor(() => expect(holder.get()?.warmRetriesUsed).toBe(1));
    emitStatus?.({ status: 'blocked', turn: 3, msg: 'approval' });
    await vi.advanceTimersByTimeAsync(BLOCKED_DEBOUNCE_MS);
    const secondResult = await second;

    expect(secondResult.outcome.kind).toBe('blocked');
    if (secondResult.outcome.kind === 'blocked') {
      expect(secondResult.outcome.reason).toContain('warm retry prompt');
    }
    expect(notes).toContainEqual(['agent status', 'blocked turn=3 approval']);
  });

  it('nudges silent idle agent once with --if idle and passes when it reports done', async () => {
    vi.useFakeTimers();
    const { fs } = makeFs();
    const handlers: { current?: OperatorHandler } = {};
    const notes: Array<[string, string | undefined]> = [];
    const sends: Array<{
      id: string;
      text: string;
      ifStatus?: 'idle' | 'working';
    }> = [];
    let emitStatus: ((event: AgentStatusEvent) => void) | undefined;
    const runner: RunnerPort = {
      start: async (spec) => {
        emitStatus = spec.onStatus;
        return { id: 'hc-1', pid: 101 };
      },
      abort: async () => true,
      wait: () => new Promise(() => undefined),
      send: async (handle, text, options) => {
        sends.push({ id: handle.id, text, ifStatus: options?.ifStatus });
        return true;
      },
    };

    const run = runAgent(
      makeContext({
        fs,
        runner,
        operator: makeOperator(handlers),
        warmSession: makeHolder(runner),
        note: async (action, detail) => {
          notes.push([action, detail]);
        },
      }),
      makeTask(),
    );
    await vi.waitFor(() => expect(emitStatus).toBeDefined());
    emitStatus?.({ status: 'idle', turn: 1 });
    await vi.advanceTimersByTimeAsync(IDLE_NUDGE_SETTLE_MS);
    expect(sends).toHaveLength(1);
    expect(sends[0]?.ifStatus).toBe('idle');
    expect(sends[0]?.text).toContain('genba operator done');
    expect(notes).toContainEqual(['agent idle nudge', 'idle turn=1']);

    emitStatus?.({ status: 'working', turn: 2 });
    queueMicrotask(() => {
      void handlers.current?.({ verb: 'done', summary: 'ok' });
    });
    await vi.advanceTimersByTimeAsync(10_000);
    const result = await run;

    expect(result.outcome.kind).toBe('passed');
    expect(sends).toHaveLength(1);
  });

  it('nudges silent done agent with plain send without --if idle', async () => {
    vi.useFakeTimers();
    const { fs } = makeFs();
    const handlers: { current?: OperatorHandler } = {};
    const sends: Array<{ ifStatus?: 'idle' | 'working' }> = [];
    let emitStatus: ((event: AgentStatusEvent) => void) | undefined;
    const runner: RunnerPort = {
      start: async (spec) => {
        emitStatus = spec.onStatus;
        return { id: 'hc-1', pid: 101 };
      },
      abort: async () => true,
      wait: () => new Promise(() => undefined),
      send: async (_handle, _text, options) => {
        sends.push({ ifStatus: options?.ifStatus });
        return true;
      },
    };

    const run = runAgent(
      makeContext({
        fs,
        runner,
        operator: makeOperator(handlers),
        warmSession: makeHolder(runner),
      }),
      makeTask(),
    );
    await vi.waitFor(() => expect(emitStatus).toBeDefined());
    emitStatus?.({ status: 'done', turn: 1 });
    await vi.advanceTimersByTimeAsync(IDLE_NUDGE_SETTLE_MS);
    expect(sends).toEqual([{ ifStatus: undefined }]);

    queueMicrotask(() => {
      void handlers.current?.({ verb: 'done', summary: 'ok' });
    });
    await vi.advanceTimersByTimeAsync(10_000);
    expect((await run).outcome.kind).toBe('passed');
  });

  it('fails early when agent returns to idle again after one nudge', async () => {
    vi.useFakeTimers();
    const { fs, files } = makeFs();
    const aborts: string[] = [];
    const sends: string[] = [];
    let emitStatus: ((event: AgentStatusEvent) => void) | undefined;
    let logPath = '';
    const runner: RunnerPort = {
      start: async (spec) => {
        emitStatus = spec.onStatus;
        logPath = spec.logPath;
        return { id: 'hc-1', pid: 101 };
      },
      abort: async (handle) => {
        aborts.push(handle.id);
        files.set(logPath, 'agent stopped talking');
        return true;
      },
      wait: () => new Promise(() => undefined),
      send: async (_handle, text) => {
        sends.push(text);
        return true;
      },
    };
    const holder = makeHolder(runner);

    const run = runAgent(
      makeContext({
        fs,
        runner,
        operator: makeOperator({}),
        warmSession: holder,
      }),
      makeTask(),
    );
    await vi.waitFor(() => expect(emitStatus).toBeDefined());
    emitStatus?.({ status: 'idle', turn: 1 });
    await vi.advanceTimersByTimeAsync(IDLE_NUDGE_SETTLE_MS);
    expect(sends).toHaveLength(1);

    emitStatus?.({ status: 'working', turn: 2 });
    emitStatus?.({ status: 'idle', turn: 2 });
    await vi.advanceTimersByTimeAsync(IDLE_NUDGE_SETTLE_MS);
    const result = await run;

    expect(aborts).toEqual(['hc-1']);
    expect(sends).toHaveLength(1);
    expect(holder.get()).toBeUndefined();
    expect(result.outcome.kind).toBe('failed');
    if (result.outcome.kind === 'failed') {
      expect(result.outcome.feedback).toContain('idle on turn 2');
      expect(result.outcome.feedback).toContain('agent stopped talking');
    }
  });

  it('does not nudge at turn 0 and cancels nudge if agent resumes working', async () => {
    vi.useFakeTimers();
    const { fs } = makeFs();
    const handlers: { current?: OperatorHandler } = {};
    const sends: string[] = [];
    let emitStatus: ((event: AgentStatusEvent) => void) | undefined;
    const runner: RunnerPort = {
      start: async (spec) => {
        emitStatus = spec.onStatus;
        return { id: 'hc-1', pid: 101 };
      },
      abort: async () => true,
      wait: () => new Promise(() => undefined),
      send: async (_handle, text) => {
        sends.push(text);
        return true;
      },
    };

    const run = runAgent(
      makeContext({
        fs,
        runner,
        operator: makeOperator(handlers),
        warmSession: makeHolder(runner),
      }),
      makeTask(),
    );
    await vi.waitFor(() => expect(emitStatus).toBeDefined());
    emitStatus?.({ status: 'idle', turn: 0 });
    await vi.advanceTimersByTimeAsync(IDLE_NUDGE_SETTLE_MS + 1_000);
    expect(sends).toEqual([]);

    emitStatus?.({ status: 'idle', turn: 1 });
    await vi.advanceTimersByTimeAsync(IDLE_NUDGE_SETTLE_MS - 500);
    emitStatus?.({ status: 'working', turn: 1 });
    await vi.advanceTimersByTimeAsync(IDLE_NUDGE_SETTLE_MS + 1_000);
    expect(sends).toEqual([]);

    queueMicrotask(() => {
      void handlers.current?.({ verb: 'done', summary: 'ok' });
    });
    await vi.advanceTimersByTimeAsync(10_000);
    expect((await run).outcome.kind).toBe('passed');
  });
});
