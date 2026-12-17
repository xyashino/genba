import { describe, expect, it, vi } from 'vitest';
import type { JobAssignment } from '@repo/contracts/jobs.contract';
import type { FsPort, LockPort } from '@repo/host/ports/fs.port';
import type { LineDefinition } from '@repo/line/line';
import { parseRepoManifest } from '@repo/line/manifest';
import type { MemoryConfig } from '@repo/line/manifest';
import { DELIVER_STATION } from '@repo/line/stations';
import type { JobContext, Workspace } from '../runtime/context.ts';
import { runMemoryAutoUpdate } from '../runtime/station-memory.ts';
import type { ForgePort } from '../ports/forge.port.ts';
import type { GitPort } from '../ports/git.port.ts';
import type {
  OperatorEndpointPort,
  OperatorHandler,
} from '../ports/operator.port.ts';
import type { RunnerCatalogPort, RunnerPort } from '@repo/runners/runner.port';

const REPO = '/repo';
const WORKTREE = '/repo/.worktrees/add-login';
const BASE_SHA = 'a1b2c3d';
const HEAD_SHA = 'e4f5a6b';
const NOW = '2026-12-14T10:00:00.000Z';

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
    diffSince: async () => 'diff --git a/src/login.ts b/src/login.ts',
    commitAll: vi.fn(async () => undefined),
    resetHard: vi.fn(async () => undefined),
    discardChanges: vi.fn(async () => undefined),
    gitDirs: async () => ({
      gitDir: `${WORKTREE}/.git`,
      gitCommonDir: `${WORKTREE}/.git`,
    }),
    ignoredPaths: async () => [],
    worktreeBranches: async () => [],
    listRefs: async () => ({}),
    updateRef: async () => undefined,
    setHead: async () => undefined,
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

const jobWith = ({
  memory,
  git = fakeGit(),
  fs = fakeFs(),
  verb = 'done',
}: {
  memory: Partial<MemoryConfig>;
  git?: GitPort;
  fs?: FsPort;
  verb?: 'done' | 'block';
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
    start: async () => ({ id: 'run-1', pid: 1 }),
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
    manifest: parseRepoManifest({ project: 'demo', memory }),
    line,
    fs,
    git,
    rootLock: {} as LockPort,
    runner,
    catalog: fakeCatalog(),
    operator,
    forgeOf: () => ({}) as ForgePort,
    selfCommand: ['genba'],
    signal: new AbortController().signal,
    note: async () => undefined,
    trackRunner: async () => undefined,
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
