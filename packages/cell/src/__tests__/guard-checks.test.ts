import { describe, expect, it, vi } from 'vitest';
import type { JobAssignment } from '@repo/contracts/jobs.contract';
import type { FsPort, LockPort } from '@repo/host/ports/fs.port';
import type { LineDefinition } from '@repo/line/line';
import { parseRepoManifest } from '@repo/line/manifest';
import type { RepoManifest } from '@repo/line/manifest';
import type {
  RunHandle,
  RunnerCatalogPort,
  RunnerPort,
  RunSpec,
} from '@repo/runners/runner.port';
import { parseRole } from '../domain/role.ts';
import type { ForgePort } from '../ports/forge.port.ts';
import type { GitPort } from '../ports/git.port.ts';
import type {
  OperatorEndpointPort,
  OperatorHandler,
} from '../ports/operator.port.ts';
import type { JobContext, Workspace } from '../runtime/context.ts';
import { guardCheckViolations } from '../runtime/guard-validator.ts';
import { runAgent } from '../runtime/station-operator.ts';

const REPO = '/repo';
const STATION_DIR = '/repo/.worktrees/fast-guard/.cell/build';
const WORKSPACE: Workspace = {
  path: '/repo/.worktrees/fast-guard',
  branch: 'feat/fast-guard',
  baseBranch: 'main',
  baseSha: 'base123',
};

const NOW = '2026-12-20T12:00:00.000Z';

const unused = (): never => {
  throw new Error('not used in test');
};

const fakeFs = (seed: Record<string, string> = {}) => {
  const files = new Map(Object.entries(seed));
  const fs: FsPort = {
    readText: async (path) => {
      const value = files.get(path);
      if (value === undefined) throw new Error(`missing ${path}`);
      return value;
    },
    writeText: async (path, text) => {
      files.set(path, text);
    },
    appendText: async (path, text) => {
      files.set(path, `${files.get(path) ?? ''}${text}`);
    },
    remove: async (path) => {
      files.delete(path);
    },
    removeDir: unused,
    exists: async (path) => files.has(path),
    list: unused,
    filesAt: async (path) =>
      [...files.keys()]
        .filter((file) => file === path || file.startsWith(`${path}/`))
        .sort(),
    readStdin: unused,
  };
  return { fs, files };
};

const fakeGit = (overrides: Partial<GitPort> = {}): GitPort => {
  const git: Partial<GitPort> = {
    currentBranch: async () => WORKSPACE.branch,
    headSha: async () => 'head123',
    changedPaths: async () => ['src/app.ts'],
    hasAuthorIdentity: async () => true,
    isRebaseInProgress: async () => false,
    isClean: async () => true,
    resetHard: async () => undefined,
    discardChanges: async () => undefined,
    ...overrides,
  };
  return git as GitPort;
};

const assignmentOf = (): JobAssignment => ({
  job: {
    id: 'job-1',
    orderId: 'order-1',
    stepId: 'step-build',
    cellId: 'cell-1',
    stationId: 'build',
    attempt: 1,
    status: 'claimed',
    runner: 'codex',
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
    slug: 'fast-guard',
    title: 'Fast guards',
    body: 'Add guard checks',
    line: 'standard',
    priority: 'medium',
    type: 'feat',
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
  feedback: null,
  incident: null,
});

const manifestOf = (envAllowlist: string[] = ['CUSTOM_VAR']): RepoManifest =>
  parseRepoManifest({
    project: 'genba',
    rules: '.agents/rules',
    skills: '.agents/skills',
    envAllowlist,
    herdr: 'core',
    memory: {
      enabled: false,
      dir: '.genba/memory',
      autoUpdate: false,
    },
    git: { baseBranch: 'main' },
  });

const makeJob = (opts: {
  fs: FsPort;
  git?: GitPort;
  runner: RunnerPort;
  operator?: OperatorEndpointPort;
  envAllowlist?: string[];
}): JobContext => ({
  cellId: 'cell-1',
  repoRoot: REPO,
  selfCommand: ['genba'],
  git: opts.git ?? fakeGit(),
  fs: opts.fs,
  runner: opts.runner,
  catalog: {
    names: () => ['codex'],
    isInstalled: async () => true,
    runtimes: async () => [],
    models: async () => ({ supported: false, models: [] }),
    supportsMode: () => true,
    restrictsReadMode: () => true,
    authEnv: () => ['OPENAI_API_KEY'],
    commandLine: () => ({ command: 'codex', args: ['run'] }),
    interactiveLaunch: () => undefined,
    parseOutput: () => undefined,
  } as RunnerCatalogPort,
  operator:
    opts.operator ??
    ({
      open: async () => ({ url: 'http://127.0.0.1:0', token: 't', env: {} }),
      close: async () => undefined,
    } as OperatorEndpointPort),
  rootLock: {} as LockPort,
  forgeOf: (): ForgePort => unused(),
  note: vi.fn(async () => undefined),
  trackRunner: async () => undefined,
  signal: new AbortController().signal,
  assignment: assignmentOf(),
  manifest: manifestOf(opts.envAllowlist),
  line: {
    name: 'standard',
    description: 'Standard line',
    changeover: {},
    operators: {},
    stations: [],
    deliver: { report: 'report.md', to: 'new-pr', requireAdr: false },
  } satisfies LineDefinition,
});

const roleMarkdown = (guardsYaml: string): string => `---
id: builder
stage: runtime
input:
  operatorCommand: string
outputs:
  report:
    file: report.md
guards:
${guardsYaml}
---
Build it.
`;

describe('guard check scripts', () => {
  it('runs every configured check sequentially and collects all failures with log tail', async () => {
    const { fs, files } = fakeFs();
    const specs: RunSpec[] = [];
    const runner: RunnerPort = {
      start: async (spec) => {
        specs.push(spec);
        await fs.appendText(spec.logPath, `output for ${spec.args[1]}\n`);
        return { id: String(specs.length) };
      },
      abort: async () => true,
      wait: async (handle) => ({ exitCode: handle.id === '2' ? 0 : 1 }),
    };
    const role = parseRole(
      roleMarkdown(`  checks:
    - exec: "first-check"
    - exec: "second-check"
    - exec: "third-check"`),
    );
    const job = makeJob({ fs, runner, envAllowlist: ['ALLOWED_FLAG'] });

    const violations = await guardCheckViolations(job, {
      role,
      workspace: WORKSPACE,
      stationDir: STATION_DIR,
      permission: 'write',
      startSha: 'start123',
    });

    expect(specs).toHaveLength(3);
    expect(specs[0]).toMatchObject({
      command: 'sh',
      args: ['-c', 'first-check'],
      cwd: WORKSPACE.path,
      env: {},
      inherit: ['ALLOWED_FLAG'],
      logPath: `${STATION_DIR}/guard.log`,
    });
    expect(violations).toHaveLength(2);
    expect(violations[0]).toContain('guard check `first-check` exited 1');
    expect(violations[0]).toContain('output for first-check');
    expect(violations[1]).toContain('guard check `third-check` exited 1');
    expect(violations[1]).toContain('output for third-check');
    expect(files.get(`${STATION_DIR}/guard.log`)).toContain('$ first-check');
  });

  it('reports timed out checks with log tail', async () => {
    const { fs } = fakeFs();
    const runner: RunnerPort = {
      start: async (spec) => {
        await fs.appendText(spec.logPath, 'still running\n');
        return { id: 'timeout-1' };
      },
      abort: async () => true,
      wait: async () => new Promise(() => undefined),
    };
    const role = parseRole(
      roleMarkdown(`  checks:
    - exec: "hang-check"
      timeout: 1s`),
    );
    const job = makeJob({ fs, runner });

    const violations = await guardCheckViolations(job, {
      role,
      workspace: WORKSPACE,
      stationDir: STATION_DIR,
      permission: 'write',
      startSha: 'start123',
    });

    expect(violations).toHaveLength(1);
    expect(violations[0]).toContain('guard check `hang-check` timed out');
    expect(violations[0]).toContain('still running');
  });

  it('returns 422 guard_failed during operator done so the agent can fix and retry', async () => {
    const { fs } = fakeFs({
      [`${REPO}/.genba/roles/builder.md`]: roleMarkdown(`  requireDiff: true
  checks:
    - exec: "check-fast"`),
    });
    const guardRuns: RunSpec[] = [];
    let guardExitCode = 1;
    let handler!: OperatorHandler;
    let releaseAgent!: () => void;
    const agentDone = new Promise<void>((resolve) => {
      releaseAgent = resolve;
    });
    const runner: RunnerPort = {
      start: async (spec) => {
        if (spec.command === 'sh') {
          guardRuns.push(spec);
          await fs.appendText(
            spec.logPath,
            guardExitCode === 0 ? 'all green\n' : 'lint failed on line 4\n',
          );
          return { id: `guard-${guardRuns.length}` };
        }
        return { id: 'agent' };
      },
      abort: async () => true,
      wait: async (handle: RunHandle) => {
        if (handle.id === 'agent') {
          await agentDone;
          return { exitCode: 0 };
        }
        return { exitCode: guardExitCode };
      },
    };
    const operator: OperatorEndpointPort = {
      open: async (fn) => {
        handler = fn;
        return { url: 'http://127.0.0.1:0', token: 't', env: {} };
      },
      close: async () => undefined,
    };
    const job = makeJob({ fs, runner, operator });
    const runPromise = runAgent(job, {
      workspace: WORKSPACE,
      stationId: 'build',
      agent: {
        profile: 'builder',
        runner: 'codex',
        timeoutMs: 10_000,
        permission: 'write',
      },
      inputs: {},
      stationInputs: [],
      verbs: ['done', 'block "<reason>"'],
      accept: (req) =>
        req.verb === 'done'
          ? { kind: 'passed' }
          : req.verb === 'block'
            ? { kind: 'blocked', reason: req.reason }
            : null,
    });

    await vi.waitFor(() => expect(handler).toBeDefined());
    await fs.writeText(`${STATION_DIR}/report.md`, '# Report\n- done\n');

    const first = await handler({ verb: 'done' });
    expect(first).toMatchObject({
      code: 422,
      type: 'guard_failed',
      violations: [expect.stringContaining('check-fast')],
    });
    expect(first).toMatchObject({
      violations: [expect.stringContaining('lint failed on line 4')],
    });

    guardExitCode = 0;
    const second = await handler({ verb: 'done' });
    expect(second).toEqual({ code: 200, accepted: true });
    expect(guardRuns).toHaveLength(2);

    releaseAgent();
    const result = await runPromise;
    expect(result.outcome.kind).toBe('passed');
    // Post-exit verification must not re-run shell guard checks.
    expect(guardRuns).toHaveLength(2);
  });

  it('skips guard shell scripts when structural guards fail or report is blocked', async () => {
    const { fs } = fakeFs({
      [`${REPO}/.genba/roles/builder.md`]: roleMarkdown(`  requireDiff: true
  checks:
    - exec: "should-not-run"`),
    });
    const guardRuns: RunSpec[] = [];
    let handler!: OperatorHandler;
    let releaseAgent!: () => void;
    const agentDone = new Promise<void>((resolve) => {
      releaseAgent = resolve;
    });
    const runner: RunnerPort = {
      start: async (spec) => {
        if (spec.command === 'sh') guardRuns.push(spec);
        return { id: spec.command === 'sh' ? 'guard' : 'agent' };
      },
      abort: async () => true,
      wait: async (handle) => {
        if (handle.id === 'agent') await agentDone;
        return { exitCode: 0 };
      },
    };
    const operator: OperatorEndpointPort = {
      open: async (fn) => {
        handler = fn;
        return { url: 'http://127.0.0.1:0', token: 't', env: {} };
      },
      close: async () => undefined,
    };
    const git = fakeGit({ changedPaths: async () => [] });
    const job = makeJob({ fs, git, runner, operator });
    const runPromise = runAgent(job, {
      workspace: WORKSPACE,
      stationId: 'build',
      agent: {
        profile: 'builder',
        runner: 'codex',
        timeoutMs: 10_000,
        permission: 'write',
      },
      inputs: {},
      stationInputs: [],
      verbs: ['done', 'block "<reason>"'],
      accept: (req) =>
        req.verb === 'done'
          ? { kind: 'passed' }
          : req.verb === 'block'
            ? { kind: 'blocked', reason: req.reason }
            : null,
    });

    await vi.waitFor(() => expect(handler).toBeDefined());

    const structuralFail = await handler({ verb: 'done' });
    expect(structuralFail).toMatchObject({ code: 422, type: 'guard_failed' });
    expect(guardRuns).toHaveLength(0);

    const blocked = await handler({ verb: 'block', reason: 'needs input' });
    expect(blocked).toEqual({ code: 200, accepted: true });
    expect(guardRuns).toHaveLength(0);

    releaseAgent();
    const result = await runPromise;
    expect(result.outcome).toEqual({ kind: 'blocked', reason: 'needs input' });
    expect(guardRuns).toHaveLength(0);
  });
});
