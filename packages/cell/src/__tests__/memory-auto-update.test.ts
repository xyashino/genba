import { describe, expect, it, vi } from 'vitest';
import type { JobAssignment } from '@repo/contracts/jobs.contract';
import type { FsPort, LockPort } from '@repo/host/ports/fs.port';
import type { LineDefinition } from '@repo/line/line';
import { DEFAULT_BUILTIN, parseRepoManifest } from '@repo/line/manifest';
import type { MemoryConfig } from '@repo/line/manifest';
import { DELIVER_STATION } from '@repo/line/stations';
import type { JobContext, Workspace } from '../runtime/context.ts';
import { runDeliverStation } from '../runtime/station-deliver.ts';
import { runMemoryAutoUpdate } from '../runtime/station-memory.ts';
import type { ForgePort } from '../ports/forge.port.ts';
import type { CommitRecord, GitPort } from '../ports/git.port.ts';
import type {
  OperatorEndpointPort,
  OperatorHandler,
} from '../ports/operator.port.ts';
import type { RunnerCatalogPort, RunnerPort } from '@repo/runners/runner.port';

const REPO = '/repo';
const WORKTREE = '/repo/.worktrees/add-login';
const BASE_SHA = 'a1b2c3d';
const HEAD_SHA = 'e4f5a6b';
const MEMORY_SHA = 'c7d8e9f';
const NOW = '2026-12-14T10:00:00.000Z';
const FAKE_TOKEN = 'ghp_' + 'm'.repeat(36);

const workspace: Workspace = {
  path: WORKTREE,
  branch: 'genba/add-login',
  baseBranch: 'main',
  baseSha: BASE_SHA,
};

const assignment: JobAssignment = {
  job: {
    id: 'job-1',
    orderId: 'order-1',
    stepId: 'step-1',
    cellId: 'once-1',
    stationId: DELIVER_STATION,
    attempt: 1,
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
    slug: 'add-login',
    title: 'Add login',
    body: 'Build the login form',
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
  feedback: null,
  incident: null,
};

const lineFields: Partial<LineDefinition> = {
  name: 'standard',
  stations: [],
  deliver: {
    to: 'new-pr',
    commit: 'build.commit',
    report: 'build.report',
    requireAdr: false,
  },
};
const line = lineFields as LineDefinition;

const fakeFs = (files: Record<string, string> = {}): FsPort => {
  const store = new Map(Object.entries(files));
  const fields: Partial<FsPort> = {
    exists: async (path) => store.has(path),
    readText: async (path) => store.get(path) ?? '',
    writeText: async (path, text) => {
      store.set(path, text);
    },
    appendText: async (path, text) => {
      store.set(path, `${store.get(path) ?? ''}${text}`);
    },
    remove: async (path) => {
      store.delete(path);
    },
    removeDir: async () => undefined,
    list: async () => [],
    filesAt: async (dir) =>
      [...store.keys()].filter(
        (path) => path === dir || path.startsWith(`${dir}/`),
      ),
  };
  return fields as FsPort;
};

const fakeGit = (overrides: Partial<GitPort> = {}): GitPort => {
  const fields: Partial<GitPort> = {
    currentBranch: async () => workspace.branch,
    headSha: async () => HEAD_SHA,
    hasAuthorIdentity: async () => true,
    isClean: async () => true,
    changedPaths: async () => ['src/login.ts'],
    addedPaths: async () => [],
    commitCountSince: async () => 1,
    commitsSince: async () => [],
    diffSince: async () => 'diff --git a/src/login.ts b/src/login.ts',
    removeTracked: vi.fn(async () => true),
    push: vi.fn(async () => undefined),
    worktreeRemove: vi.fn(async () => undefined),
    commitAll: vi.fn(async () => undefined),
    resetHard: vi.fn(async () => undefined),
    discardChanges: vi.fn(async () => undefined),
    ...overrides,
  };
  return fields as GitPort;
};

const fakeCatalog = (): RunnerCatalogPort => {
  const fields: Partial<RunnerCatalogPort> = {
    isInstalled: async () => true,
    runtimes: async () => [],
    models: async () => ({ supported: false, models: [] }),
    supportsMode: () => true,
    restrictsReadMode: () => true,
    commandLine: () => ({ command: 'claude', args: [] }),
    authEnv: () => [],
    parseOutput: () => ({}),
  };
  return fields as RunnerCatalogPort;
};

const fakeForge = (overrides: Partial<ForgePort> = {}): ForgePort => {
  const publishPr =
    overrides.publishPr ??
    vi.fn(async () => ({
      url: 'https://example.invalid/pr/1',
      number: 1,
      warnings: [],
    }));
  const fields: Partial<ForgePort> = { ...overrides, publishPr };
  return fields as ForgePort;
};

const jobWith = ({
  memory,
  git = fakeGit(),
  fs = fakeFs(),
  forge = fakeForge(),
  verb = 'done',
  deliver,
  deliverTo = 'new-pr',
  onRunnerStart,
}: {
  memory: Partial<MemoryConfig>;
  git?: GitPort;
  fs?: FsPort;
  forge?: ForgePort;
  verb?: 'done' | 'block';
  deliver?: boolean;
  deliverTo?: 'new-pr' | 'branch';
  onRunnerStart?: () => void;
}): JobContext => {
  let handler: OperatorHandler | undefined;
  const operator: OperatorEndpointPort = {
    open: async (handle) => {
      handler = handle;
      return { url: 'http://127.0.0.1:0', token: 'tok', env: {} };
    },
    close: async () => undefined,
  };
  const runner: RunnerPort = {
    start: async () => {
      onRunnerStart?.();
      return { id: 'run-1', pid: 1 };
    },
    abort: async () => true,
    wait: async () => {
      if (verb === 'done') {
        await fs.writeText(`${WORKTREE}/.cell/memory/report.md`, '- Updated\n');
        await handler?.({ verb: 'done' });
      } else {
        await handler?.({ verb: 'block', reason: 'unclear diff' });
      }
      return { exitCode: 0 };
    },
  };
  return {
    cellId: 'once-1',
    repoRoot: REPO,
    assignment,
    manifest: parseRepoManifest({
      project: 'demo',
      builtin: DEFAULT_BUILTIN,
      memory,
    }),
    line: {
      ...line,
      deliver: { ...line.deliver, to: deliverTo },
    },
    fs,
    git,
    rootLock: {} as LockPort,
    runner,
    catalog: fakeCatalog(),
    operator,
    forgeOf: () => forge,
    selfCommand: ['genba'],
    signal: new AbortController().signal,
    note: async () => undefined,
    trackRunner: async () => undefined,
    ...(deliver === undefined ? {} : { deliver }),
  };
};

describe('pre-deliver memory auto-update', () => {
  it('skips when memory is disabled or autoUpdate is off', async () => {
    const git = fakeGit({ isClean: async () => false });

    expect(
      await runMemoryAutoUpdate(
        jobWith({ memory: { enabled: false, autoUpdate: true }, git }),
        workspace,
      ),
    ).toBeUndefined();
    expect(
      await runMemoryAutoUpdate(
        jobWith({ memory: { enabled: true, autoUpdate: false }, git }),
        workspace,
      ),
    ).toBeUndefined();
    expect(git.commitAll).not.toHaveBeenCalled();
  });

  it('commits memory edits when autoUpdate is enabled and kaizen updates memory', async () => {
    const git = fakeGit({
      isClean: async () => false,
      changedPaths: async (_cwd, since) =>
        since === HEAD_SHA
          ? ['.genba/memory/notes/auth/login.md']
          : ['src/login.ts'],
    });
    const fs = fakeFs({
      [`${WORKTREE}/src/login.ts`]: 'export const login = () => true;\n',
      [`${WORKTREE}/.genba/memory/notes/auth/login.md`]:
        '---\ntitle: Login\nsummary: Login flow\nsources: [src/login.ts]\npaths: [src/login.ts]\n---\n# Login\n',
    });

    const warning = await runMemoryAutoUpdate(
      jobWith({ memory: { enabled: true, autoUpdate: true }, git, fs }),
      workspace,
    );

    expect(warning).toBeUndefined();
    expect(git.commitAll).toHaveBeenCalledTimes(1);
    expect(git.resetHard).not.toHaveBeenCalled();
  });

  it('skips committing when kaizen finishes with no memory changes', async () => {
    const git = fakeGit({
      isClean: async () => true,
      changedPaths: async (_cwd, since) =>
        since === HEAD_SHA ? [] : ['src/login.ts'],
    });

    const warning = await runMemoryAutoUpdate(
      jobWith({ memory: { enabled: true, autoUpdate: true }, git }),
      workspace,
    );

    expect(warning).toBeUndefined();
    expect(git.commitAll).not.toHaveBeenCalled();
  });

  it('rolls back partial changes and warns when kaizen blocks', async () => {
    const git = fakeGit({ isClean: async () => false });

    const warning = await runMemoryAutoUpdate(
      jobWith({
        memory: { enabled: true, autoUpdate: true },
        git,
        verb: 'block',
      }),
      workspace,
    );

    expect(warning).toBe('memory auto-update skipped: unclear diff');
    expect(git.resetHard).toHaveBeenCalledWith(WORKTREE, HEAD_SHA);
    expect(git.discardChanges).toHaveBeenCalledWith(WORKTREE);
    expect(git.commitAll).not.toHaveBeenCalled();
  });
});

describe('deliver kaizen ordering', () => {
  it('skips kaizen when deliver.to is branch or delivery is local', async () => {
    const onRunnerStart = vi.fn();

    await runDeliverStation(
      jobWith({
        memory: { enabled: true, autoUpdate: true },
        deliverTo: 'branch',
        onRunnerStart,
      }),
      workspace,
    );
    await runDeliverStation(
      jobWith({
        memory: { enabled: true, autoUpdate: true },
        deliver: false,
        onRunnerStart,
      }),
      workspace,
    );

    expect(onRunnerStart).not.toHaveBeenCalled();
  });

  it('skips kaizen when PR template is invalid', async () => {
    const onRunnerStart = vi.fn();
    const fs = fakeFs({
      [`${REPO}/.genba/templates/pr.md`]: '{{unknown}}\n',
    });

    const run = await runDeliverStation(
      jobWith({
        memory: { enabled: true, autoUpdate: true },
        fs,
        onRunnerStart,
      }),
      workspace,
    );

    expect(run.outcome.kind).toBe('env_error');
    expect(onRunnerStart).not.toHaveBeenCalled();
  });

  it('skips kaizen when initial outgoing secret scan fails', async () => {
    const onRunnerStart = vi.fn();
    const secretCommit: CommitRecord = {
      sha: HEAD_SHA,
      message: 'feat(auth): add login',
      paths: ['src/login.ts'],
      added: [
        { path: 'src/login.ts', line: 1, text: `const t = '${FAKE_TOKEN}'` },
      ],
    };
    const git = fakeGit({ commitsSince: async () => [secretCommit] });

    const run = await runDeliverStation(
      jobWith({
        memory: { enabled: true, autoUpdate: true },
        git,
        onRunnerStart,
      }),
      workspace,
    );

    expect(run.outcome.kind).toBe('env_error');
    expect(onRunnerStart).not.toHaveBeenCalled();
  });

  it('blocks push and rolls back memory commit when kaizen introduces a secret', async () => {
    const memoryCommit: CommitRecord = {
      sha: MEMORY_SHA,
      message: 'docs(memory): update repo memory',
      paths: ['.genba/memory/notes/auth.md'],
      added: [
        {
          path: '.genba/memory/notes/auth.md',
          line: 1,
          text: `token=${FAKE_TOKEN}`,
        },
      ],
    };
    const forge = fakeForge();
    const git = fakeGit({
      isClean: async () => false,
      commitsSince: async (_cwd, since) =>
        since === HEAD_SHA ? [memoryCommit] : [],
    });

    const run = await runDeliverStation(
      jobWith({
        memory: { enabled: true, autoUpdate: true },
        git,
        forge,
      }),
      workspace,
    );

    expect(run.outcome).toMatchObject({ kind: 'env_error' });
    expect(git.resetHard).toHaveBeenCalledWith(WORKTREE, HEAD_SHA);
    expect(git.discardChanges).toHaveBeenCalledWith(WORKTREE);
    expect(git.push).not.toHaveBeenCalled();
    expect(forge.publishPr).not.toHaveBeenCalled();
  });

  it('rolls back memory commit when pushBranch throws', async () => {
    const memoryCommit: CommitRecord = {
      sha: MEMORY_SHA,
      message: 'docs(memory): update repo memory',
      paths: ['.genba/memory/notes/auth.md'],
      added: [],
    };
    const forge = fakeForge();
    const git = fakeGit({
      isClean: async () => false,
      commitsSince: async (_cwd, since) =>
        since === HEAD_SHA ? [memoryCommit] : [],
      push: vi.fn(async () => {
        throw new Error('push rejected');
      }),
    });

    await expect(
      runDeliverStation(
        jobWith({
          memory: { enabled: true, autoUpdate: true },
          git,
          forge,
        }),
        workspace,
      ),
    ).rejects.toThrow('push rejected');
    expect(git.resetHard).toHaveBeenCalledWith(WORKTREE, HEAD_SHA);
    expect(git.discardChanges).toHaveBeenCalledWith(WORKTREE);
    expect(forge.publishPr).not.toHaveBeenCalled();
  });

  it('rolls back memory commit when publishPr throws', async () => {
    const memoryCommit: CommitRecord = {
      sha: MEMORY_SHA,
      message: 'docs(memory): update repo memory',
      paths: ['.genba/memory/notes/auth.md'],
      added: [],
    };
    const forge = fakeForge({
      publishPr: vi.fn(async () => {
        throw new Error('forge unavailable');
      }),
    });
    const git = fakeGit({
      isClean: async () => false,
      commitsSince: async (_cwd, since) =>
        since === HEAD_SHA ? [memoryCommit] : [],
    });

    await expect(
      runDeliverStation(
        jobWith({
          memory: { enabled: true, autoUpdate: true },
          git,
          forge,
        }),
        workspace,
      ),
    ).rejects.toThrow('forge unavailable');
    expect(git.resetHard).toHaveBeenCalledWith(WORKTREE, HEAD_SHA);
    expect(git.discardChanges).toHaveBeenCalledWith(WORKTREE);
  });

  it('runs kaizen once after order removal and right before push and publishPr', async () => {
    const order: string[] = [];
    const memoryCommit: CommitRecord = {
      sha: MEMORY_SHA,
      message: 'docs(memory): update repo memory',
      paths: ['.genba/memory/notes/auth.md'],
      added: [],
    };
    const fs = fakeFs({
      [`${WORKTREE}/src/login.ts`]: 'export const login = () => true;\n',
      [`${WORKTREE}/.genba/memory/notes/auth.md`]:
        '---\ntitle: Auth\nsummary: Auth flow\nsources: [src/login.ts]\npaths: [src/login.ts]\n---\n# Auth\n',
    });
    const forge = fakeForge({
      publishPr: vi.fn(async () => {
        order.push('publishPr');
        return {
          url: 'https://example.invalid/pr/1',
          number: 1,
          warnings: [],
        };
      }),
    });
    const git = fakeGit({
      isClean: async () => false,
      changedPaths: async (_cwd, since) =>
        since === HEAD_SHA ? ['.genba/memory/notes/auth.md'] : ['src/login.ts'],
      removeTracked: vi.fn(async () => {
        order.push('removeOrder');
        return true;
      }),
      commitAll: vi.fn(async () => {
        order.push('commitMemory');
      }),
      commitsSince: async (_cwd, since) =>
        since === HEAD_SHA ? [memoryCommit] : [],
      push: vi.fn(async () => {
        order.push('push');
      }),
    });

    const run = await runDeliverStation(
      jobWith({
        memory: { enabled: true, autoUpdate: true },
        fs,
        git,
        forge,
        onRunnerStart: () => order.push('kaizen'),
      }),
      workspace,
    );

    expect(run.outcome).toMatchObject({
      kind: 'passed',
      prUrl: 'https://example.invalid/pr/1',
    });
    expect(order).toEqual([
      'removeOrder',
      'kaizen',
      'commitMemory',
      'push',
      'publishPr',
    ]);
    expect(git.resetHard).not.toHaveBeenCalled();
  });
});
