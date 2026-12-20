import { describe, expect, it, vi } from 'vitest';
import type { JobAssignment } from '@repo/contracts/jobs.contract';
import type { FsPort, LockPort } from '@repo/host/ports/fs.port';
import type { LineDefinition } from '@repo/line/line';
import type { RepoManifest } from '@repo/line/manifest';
import type { RunnerCatalogPort, RunnerPort } from '@repo/runners/runner.port';
import { parseRole } from '../domain/role.ts';
import type { ForgePort } from '../ports/forge.port.ts';
import type { GitPort } from '../ports/git.port.ts';
import type { OperatorEndpointPort } from '../ports/operator.port.ts';
import type { JobContext } from '../runtime/context.ts';
import { guardViolations } from '../runtime/guard-validator.ts';
import {
  runDeliverStation,
  runEscalation,
} from '../runtime/station-deliver.ts';
import { runOperatorStation } from '../runtime/station-operator.ts';
import { ensureWorktree, worktreePathOf } from '../runtime/worktree.ts';

const REPO = '/repo';
const SLUG = 'rebase-feat-login';
const PR_BRANCH = 'feat/login';
const BASE_SHA = 'a1b2c3d';
const HEAD_SHA = 'e4f5a6b';
const REPLACES_SHA = '9988776';
const NOW = '2026-12-18T10:00:00.000Z';

const REBASER_ROLE = vi.hoisted(
  () => `---
id: rebaser
stage: runtime
rules: []
skills: []
input:
  order: string
  checks: string
  feedback: string
  operatorCommand: string
outputs:
  report:
    file: report.md
guards:
  preserveCommits: true
---
Rebase {{order}}
`,
);

vi.mock('../builtin/registry.ts', () => ({
  BUILTIN_ROLES: {
    rebaser: REBASER_ROLE,
  },
}));

const assignmentOf = (stationId: string): JobAssignment => ({
  job: {
    id: 'job-1',
    orderId: 'order-1',
    stepId: 'step-1',
    cellId: 'once-1',
    stationId,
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
    slug: SLUG,
    title: 'Rebase feat/login',
    body: 'Resolve rebase conflicts',
    line: 'rebase',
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
});

const memoryFs = (initial: Record<string, string> = {}) => {
  const files = new Map<string, string>(Object.entries(initial));
  const port: FsPort = {
    readText: async (path) => {
      const value = files.get(path);
      if (value === undefined) throw new Error(`ENOENT: ${path}`);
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
    removeDir: async () => undefined,
    exists: async (path) => files.has(path),
    list: async () => [],
    filesAt: async () => [],
    readStdin: async () => '',
  };
  return { port, files };
};

const fakeGit = (overrides: Partial<GitPort> = {}): GitPort =>
  ({
    currentBranch: async () => PR_BRANCH,
    changedPaths: async () => [],
    excludeLocally: async () => undefined,
    branchHead: async () => null,
    worktreeAdd: async () => undefined,
    worktreeAttach: async () => undefined,
    worktreeRemove: async () => undefined,
    baseRef: async (_cwd, base) => base,
    mergeBase: async () => BASE_SHA,
    commitCountSince: async () => 1,
    isClean: async () => true,
    isRebaseInProgress: async () => false,
    hasAuthorIdentity: async () => true,
    commitAll: async () => undefined,
    commitsSince: async () => [],
    headSha: async () => HEAD_SHA,
    push: async () => undefined,
    addedPaths: async () => [],
    removeTracked: async () => false,
    ...overrides,
  }) as GitPort;

const rebaseLine: LineDefinition = {
  name: 'rebase',
  description: 'Rebase PR branch',
  changeover: {},
  operators: {
    rebaser: {
      profile: 'rebaser',
      runner: 'claude',
      timeoutMs: 1_800_000,
      permission: 'write',
    },
  },
  stations: [
    {
      id: 'rebase',
      kind: 'operator',
      operator: 'rebaser',
      inputs: [],
    },
  ],
  deliver: {
    report: 'rebase.report',
    to: 'branch',
    requireAdr: false,
  },
};

const manifestFields: Partial<RepoManifest> = {
  project: 'demo',
  rules: '.agents/rules',
  skills: '.agents/skills',
  herdr: false,
  envAllowlist: [],
  memory: { enabled: false, dir: '.genba/memory', autoUpdate: false },
  git: { provider: 'github', baseBranch: 'main' },
  defaults: { line: 'standard', cells: 1, minRemainingUsagePct: 10 },
};
const manifest = manifestFields as RepoManifest;

const jobOf = (
  stationId: string,
  overrides: Partial<JobContext> = {},
): JobContext =>
  ({
    cellId: 'once-1',
    repoRoot: REPO,
    selfCommand: ['genba'],
    assignment: assignmentOf(stationId),
    manifest,
    line: rebaseLine,
    fs: memoryFs().port,
    git: fakeGit(),
    rootLock: {} as LockPort,
    signal: new AbortController().signal,
    note: async () => undefined,
    trackRunner: async () => undefined,
    ...overrides,
  }) as JobContext;

describe('Cell rebase runtime', () => {
  it('guardViolations rejects active rebase and dirty tree for rebaser and passes clean completed rebase', async () => {
    const role = parseRole(REBASER_ROLE);
    const workspace = {
      path: worktreePathOf(REPO, SLUG),
      branch: PR_BRANCH,
      baseBranch: 'main',
      baseSha: BASE_SHA,
    };
    const stationDir = `${workspace.path}/.cell/rebase`;
    const fs = memoryFs({
      [`${stationDir}/report.md`]: '## Resolved\n- src/app.ts\n',
    }).port;

    const failed = await guardViolations(
      jobOf('rebase', {
        fs,
        git: fakeGit({
          isRebaseInProgress: async () => true,
          isClean: async () => false,
        }),
      }),
      { role, workspace, stationDir, permission: 'write', startSha: HEAD_SHA },
    );
    expect(failed).toEqual([
      'role "rebaser" cannot finish while a rebase is still in progress',
      'role "rebaser" requires a clean worktree after rebase',
    ]);

    const passed = await guardViolations(
      jobOf('rebase', {
        fs,
        git: fakeGit({
          isRebaseInProgress: async () => false,
          isClean: async () => true,
        }),
      }),
      { role, workspace, stationDir, permission: 'write', startSha: HEAD_SHA },
    );
    expect(passed).toEqual([]);
  });

  it('runOperatorStation skips checkpoint commit for rebaser and honors herdr override', async () => {
    const workspace = {
      path: worktreePathOf(REPO, SLUG),
      branch: PR_BRANCH,
      baseBranch: 'main',
      baseSha: BASE_SHA,
    };
    const reportPath = `${workspace.path}/.cell/rebase/report.md`;
    const { port: fs } = memoryFs();
    const commitAll = vi.fn(async () => undefined);
    const commandLine = vi.fn(() => ({
      command: 'claude',
      args: ['-p', 'prompt'],
    }));
    const start = vi.fn(async () => ({
      id: 'run-1',
      pid: 123,
      marker: 'claude',
    }));

    const operator: OperatorEndpointPort = {
      open: async (handle) => {
        await fs.writeText(reportPath, '## Resolved\n- Clean rebase\n');
        await handle({ verb: 'done' });
        return { url: 'http://127.0.0.1:0', token: 'tok', env: {} };
      },
      close: async () => undefined,
    };
    const catalogFields: Partial<RunnerCatalogPort> = {
      isInstalled: async () => true,
      restrictsReadMode: () => true,
      commandLine,
      authEnv: () => [],
      parseOutput: () => undefined,
    };
    const catalog = catalogFields as RunnerCatalogPort;
    const runnerFields: Partial<RunnerPort> = {
      start,
      wait: async () => ({ exitCode: 0 }),
      abort: async () => true,
    };
    const runner = runnerFields as RunnerPort;

    const job = jobOf('rebase', {
      fs,
      herdr: 'core',
      git: fakeGit({ commitAll }),
      operator,
      catalog,
      runner,
    });

    const result = await runOperatorStation(
      job,
      workspace,
      rebaseLine.stations[0] as Extract<
        LineDefinition['stations'][number],
        { kind: 'operator' }
      >,
    );

    expect(result.outcome.kind).toBe('passed');
    expect(commitAll).not.toHaveBeenCalled();
    expect(commandLine).toHaveBeenCalledWith(
      'claude',
      expect.any(String),
      expect.objectContaining({ headless: false }),
    );
    expect(start).toHaveBeenCalledWith(
      expect.objectContaining({
        pane: expect.objectContaining({ tab: `rebase:${SLUG}`, mode: 'core' }),
      }),
    );
  });

  it('ensureWorktree attaches explicit branch and preserves existing .cell/replaces or records replacesSha', async () => {
    const worktreeAttach = vi.fn(async () => undefined);
    const worktreePath = worktreePathOf(REPO, SLUG);
    const replacesFile = `${worktreePath}/.cell/replaces`;

    const freshFs = memoryFs();
    const freshWorkspace = await ensureWorktree(
      jobOf('rebase', {
        branch: PR_BRANCH,
        replacesSha: REPLACES_SHA,
        fs: freshFs.port,
        git: fakeGit({
          branchHead: async (_root, branch) =>
            branch === PR_BRANCH ? HEAD_SHA : null,
          worktreeAttach,
        }),
      }),
    );

    expect(freshWorkspace.branch).toBe(PR_BRANCH);
    expect(worktreeAttach).toHaveBeenCalledWith(REPO, worktreePath, PR_BRANCH);
    expect(freshFs.files.get(replacesFile)).toBe(`${REPLACES_SHA}\n`);

    const existingFs = memoryFs({
      [`${worktreePath}/.git`]: 'gitdir: ...',
      [replacesFile]: 'oldsha111\n',
    });
    await ensureWorktree(
      jobOf('rebase', {
        branch: PR_BRANCH,
        replacesSha: REPLACES_SHA,
        fs: existingFs.port,
        git: fakeGit(),
      }),
    );
    expect(existingFs.files.get(replacesFile)).toBe('oldsha111\n');
  });

  it('runDeliverStation with deliver.to branch pushes with replaces SHA and skips order removal and publishPr', async () => {
    const pushed = vi.fn(async () => undefined);
    const removeTracked = vi.fn(async () => true);
    const publishPr = vi.fn(async () => ({
      url: 'https://example.invalid/pr/1',
      number: 1,
      warnings: [],
    }));
    const forgeFields: Partial<ForgePort> = { publishPr };
    const forge = forgeFields as ForgePort;
    const { port: fs } = memoryFs({
      [`${worktreePathOf(REPO, SLUG)}/.cell/rebase/report.md`]:
        '## Resolved\n- Clean\n',
    });

    const run = await runDeliverStation(
      jobOf('deliver', {
        branch: PR_BRANCH,
        replacesSha: REPLACES_SHA,
        fs,
        git: fakeGit({ push: pushed, removeTracked }),
        forgeOf: () => forge,
      }),
      {
        path: worktreePathOf(REPO, SLUG),
        branch: PR_BRANCH,
        baseBranch: 'main',
        baseSha: BASE_SHA,
      },
    );

    expect(run.outcome).toEqual({
      kind: 'passed',
      prUrl: undefined,
      prNumber: undefined,
    });
    expect(removeTracked).not.toHaveBeenCalled();
    expect(publishPr).not.toHaveBeenCalled();
    expect(pushed).toHaveBeenCalledWith(
      worktreePathOf(REPO, SLUG),
      PR_BRANCH,
      REPLACES_SHA,
    );
  });

  it('runEscalation preserves existing PR title and attaches genba:rebase for rebase orders', async () => {
    const publishPr = vi.fn(async () => ({
      url: 'https://example.invalid/pr/42',
      number: 42,
      warnings: [],
    }));
    const upsertAndonIssue = vi.fn(async () => ({
      url: 'https://example.invalid/issues/99',
      number: 99,
      warnings: [],
    }));
    const forgeFields: Partial<ForgePort> = { publishPr, upsertAndonIssue };
    const forge = forgeFields as ForgePort;
    const { port: fs } = memoryFs({
      [`${worktreePathOf(REPO, 'rebase-pr-42')}/.git`]: 'gitdir: ...',
    });
    const baseAssignment = assignmentOf('escalate');
    const rebaseJob = jobOf('escalate', {
      assignment: {
        ...baseAssignment,
        order: {
          ...baseAssignment.order,
          slug: 'rebase-pr-42',
          title: 'Rebase PR #42 (feat/login onto main)',
          line: 'rebase',
        },
        incident: {
          id: 'inc-1',
          stationId: 'rebase',
          reason: 'operator_blocked',
          summary: 'conflict too complex',
          diagnosis: null,
        },
      },
      branch: PR_BRANCH,
      fs,
      git: fakeGit({
        commitCountSince: async () => 1,
      }),
      forgeOf: () => forge,
    });

    const run = await runEscalation(rebaseJob);

    expect(run.outcome.kind).toBe('escalated');
    expect(publishPr).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Rebase PR #42 (feat/login onto main)',
        preserveTitle: true,
        labels: [
          {
            name: 'genba:rebase',
            color: '1D76DB',
            description: 'Automated rebase in progress or blocked',
          },
        ],
      }),
    );
  });

  it('runEscalation keeps chore(genba): WIP title for non-rebase orders', async () => {
    const publishPr = vi.fn(async () => ({
      url: 'https://example.invalid/pr/10',
      number: 10,
      warnings: [],
    }));
    const upsertAndonIssue = vi.fn(async () => ({
      url: 'https://example.invalid/issues/11',
      number: 11,
      warnings: [],
    }));
    const forgeFields: Partial<ForgePort> = { publishPr, upsertAndonIssue };
    const forge = forgeFields as ForgePort;
    const { port: fs } = memoryFs({
      [`${worktreePathOf(REPO, 'feat-login')}/.git`]: 'gitdir: ...',
    });
    const baseAssignment = assignmentOf('escalate');
    const normalJob = jobOf('escalate', {
      line: { ...rebaseLine, name: 'standard' },
      assignment: {
        ...baseAssignment,
        order: {
          ...baseAssignment.order,
          slug: 'feat-login',
          title: 'Add login',
          line: 'standard',
        },
        incident: {
          id: 'inc-2',
          stationId: 'build',
          reason: 'operator_blocked',
          summary: 'needs input',
          diagnosis: null,
        },
      },
      branch: PR_BRANCH,
      fs,
      git: fakeGit({
        commitCountSince: async () => 1,
      }),
      forgeOf: () => forge,
    });

    const run = await runEscalation(normalJob);

    expect(run.outcome.kind).toBe('escalated');
    const call = (publishPr.mock.calls as unknown[][])[0]![0] as Record<
      string,
      unknown
    >;
    expect(call.title).toBe('chore(genba): WIP Add login');
    expect(call.preserveTitle).toBeUndefined();
    expect(call.labels).toBeUndefined();
  });
});
