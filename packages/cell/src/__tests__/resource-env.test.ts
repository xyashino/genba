import { describe, expect, it, vi } from 'vitest';
import type { JobAssignment } from '@repo/contracts/jobs.contract';
import { parseLine } from '@repo/line/line';
import type { RepoManifest } from '@repo/line/manifest';
import {
  CELL_TOKEN_ENV,
  DAEMON_URL_ENV,
  DB_NAME_ENV,
  PORT_BASE_ENV,
  SLOT_ENV,
} from '@repo/line/runtime-paths';
import { childEnvOf } from '@repo/runners/child-env';
import type { RunnerPort, RunSpec } from '@repo/runners/runner.port';
import type { FsPort } from '@repo/host/ports/fs.port';
import type { GitPort } from '../ports/git.port.ts';
import { resourceEnvOf } from '../runtime/context.ts';
import type { JobContext, Workspace } from '../runtime/context.ts';
import { runCellLoop } from '../runtime/loop.ts';
import { runInspectionStation } from '../runtime/station-inspection.ts';
import { runOperatorStation } from '../runtime/station-operator.ts';
import { ensureWorktree, runWorktreeHook } from '../runtime/worktree.ts';

const NOW = '2026-12-20T00:00:00.000Z';
const RESOURCES = {
  slotIndex: 1,
  portBase: 10_100,
  dbName: 'genba_slot_1',
};

const unused = (): never => {
  throw new Error('not used in test');
};

const makeManifest = (): RepoManifest =>
  ({
    project: 'genba',
    rules: '.agents/rules',
    skills: '.agents/skills',
    memory: { enabled: false, dir: '.genba/memory', autoUpdate: false },
    herdr: false,
    envAllowlist: [CELL_TOKEN_ENV, DAEMON_URL_ENV],
    operators: {},
    mechanic: {
      profile: 'mechanic',
      runner: 'claude',
      model: 'sonnet',
      timeout: '20m',
      timeoutMs: 1_200_000,
      permission: 'read',
    },
    git: { provider: 'github', baseBranch: 'main' },
    defaults: { line: 'standard', cells: 1, minRemainingUsagePct: 10 },
  }) as RepoManifest;

const makeAssignment = (): JobAssignment => ({
  job: {
    id: 'job-1',
    orderId: 'order-1',
    stepId: 'step-1',
    cellId: 'cell-2',
    stationId: 'build',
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
    slug: 'add-leases',
    title: 'Add leases',
    body: 'body',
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
});

const makeJob = (specs: RunSpec[]): JobContext => {
  const files = new Map<string, string>();
  const fs: FsPort = {
    readText: async (path) => files.get(path) ?? '',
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
    readStdin: unused,
  };
  const git: GitPort = {
    currentBranch: unused,
    isClean: async () => true,
    status: unused,
    headSha: async () => 'abc123',
    hasCommit: unused,
    hasAuthorIdentity: async () => true,
    excludeLocally: async () => undefined,
    remoteUrl: async () => null,
    hasRemoteBranch: async () => false,
    branchHead: async () => null,
    worktreeAdd: async () => undefined,
    worktreeAttach: async () => undefined,
    worktreeRemove: async () => undefined,
    deleteBranch: async () => undefined,
    commit: unused,
    removeTracked: unused,
    push: unused,
    resetHard: unused,
    baseRef: async () => 'origin/main',
    mergeBase: async () => 'abc123',
    mergeBaseOf: unused,
    patchBetween: unused,
    statBetween: unused,
    changedPaths: unused,
    addedPaths: unused,
    discardChanges: async () => undefined,
    commitAll: async () => undefined,
    diffSince: async () => '',
    commitCountSince: unused,
    commitsSince: unused,
    fetch: unused,
    rebase: unused,
    rebaseAbort: unused,
    isRebaseInProgress: unused,
    aheadBehind: unused,
  };
  const runner: RunnerPort = {
    start: async (spec) => {
      specs.push(spec);
      return { id: 'run-1', pid: 42 };
    },
    wait: async () => ({ exitCode: 0 }),
    abort: async () => true,
  };
  const line = parseLine(
    [
      'name: standard',
      'description: Resource env test line',
      'operators:',
      '  builder:',
      '    profile: builder',
      '    runner: claude',
      '    model: haiku',
      '    timeout: 10m',
      '    permission: write',
      'mechanic:',
      '  profile: mechanic',
      '  runner: claude',
      '  model: sonnet',
      '  timeout: 10m',
      '  permission: read',
      'changeover:',
      '  root:',
      '    exec:',
      '      - echo root',
      '    timeout: 5s',
      '  worktree:',
      '    exec:',
      '      - echo wt',
      '    timeout: 5s',
      'stations:',
      '  - id: build',
      '    kind: operator',
      '    operator: builder',
      '    inputs: []',
      '  - id: gate',
      '    kind: inspection',
      '    timeout: 5s',
      '    exec:',
      '      - echo check',
      'deliver:',
      '  commit: build.commit',
      '  report: build.report',
      '  to: new-pr',
      '  requireAdr: false',
    ].join('\n'),
  );

  return {
    cellId: 'cell-2',
    repoRoot: '/repo',
    selfCommand: ['genba'],
    git,
    fs,
    runner,
    catalog: {
      names: () => ['claude'],
      runtimes: unused,
      models: unused,
      supportsMode: () => true,
      isInstalled: async () => true,
      restrictsReadMode: () => true,
      commandLine: () => ({ command: 'claude', args: ['-p', 'hi'] }),
      authEnv: () => [],
      parseOutput: () => undefined,
    },
    operator: {
      open: async () => ({
        url: 'http://127.0.0.1:9',
        token: 'cycle-token',
        env: { GENBA_OPERATOR_URL: 'http://127.0.0.1:9' },
      }),
      close: async () => undefined,
    },
    rootLock: {
      withLock: async (_dir, _signal, work) => work(),
    },
    forgeOf: unused,
    note: async () => undefined,
    trackRunner: async () => undefined,
    signal: new AbortController().signal,
    resources: RESOURCES,
    assignment: makeAssignment(),
    manifest: makeManifest(),
    line,
  };
};

describe('cell resource environment', () => {
  it('returns only slot, port base, and db name from resourceEnvOf', () => {
    const env = resourceEnvOf({ resources: RESOURCES });
    expect(env).toEqual({
      [SLOT_ENV]: '1',
      [PORT_BASE_ENV]: '10100',
      [DB_NAME_ENV]: 'genba_slot_1',
    });
    expect(env).not.toHaveProperty(CELL_TOKEN_ENV);
    expect(env).not.toHaveProperty(DAEMON_URL_ENV);
    expect(resourceEnvOf({ resources: undefined })).toEqual({});
  });

  it('passes resource env explicitly to changeover hooks, inspection checks, and operator agents while stripping daemon secrets', async () => {
    const specs: RunSpec[] = [];
    const job = makeJob(specs);
    const workspace: Workspace = {
      path: '/repo/.worktrees/add-leases',
      branch: 'feat/add-leases',
      baseBranch: 'main',
      baseSha: 'abc123',
    };
    const parentEnv = {
      PATH: '/usr/bin',
      [CELL_TOKEN_ENV]: 'secret-cell-token',
      [DAEMON_URL_ENV]: 'http://127.0.0.1:7072',
    };

    const buildStation = job.line.stations.find(
      (station) => station.kind === 'operator',
    )!;
    const gateStation = job.line.stations.find(
      (station) => station.kind === 'inspection',
    )!;

    await ensureWorktree(job, { changeover: true });
    await runWorktreeHook(job, workspace);
    await runInspectionStation(job, workspace, gateStation);
    const baseExists = job.fs.exists.bind(job.fs);
    vi.spyOn(job.fs, 'exists').mockImplementation(async (path) =>
      path.includes('.agents/') ? true : baseExists(path),
    );
    await runOperatorStation(job, workspace, buildStation);

    expect(specs).toHaveLength(4);
    for (const spec of specs) {
      const effective = childEnvOf(spec.env, spec.inherit, parentEnv);
      expect(effective[SLOT_ENV]).toBe('1');
      expect(effective[PORT_BASE_ENV]).toBe('10100');
      expect(effective[DB_NAME_ENV]).toBe('genba_slot_1');
      expect(effective[CELL_TOKEN_ENV]).toBeUndefined();
      expect(effective[DAEMON_URL_ENV]).toBeUndefined();
    }
    expect(specs[3]!.env['GENBA_OPERATOR_URL']).toBe('http://127.0.0.1:9');
  });

  it('populates default slot 0 resource env for once-* runs without daemon resources', async () => {
    const specs: RunSpec[] = [];
    const job = makeJob(specs);
    const abort = new AbortController();
    const manifestJson = JSON.stringify({ project: 'Demo App' });
    const lineYaml = [
      'name: standard',
      'description: Resource env fallback line',
      'operators:',
      '  builder:',
      '    profile: builder',
      '    runner: claude',
      '    model: haiku',
      '    timeout: 10m',
      '    permission: write',
      'mechanic:',
      '  profile: mechanic',
      '  runner: claude',
      '  model: sonnet',
      '  timeout: 10m',
      '  permission: read',
      'stations:',
      '  - id: build',
      '    kind: operator',
      '    operator: builder',
      '    inputs: []',
      '  - id: gate',
      '    kind: inspection',
      '    exec:',
      '      - echo ok',
      '    timeout: 5s',
      'deliver:',
      '  commit: build.commit',
      '  report: build.report',
      '  to: new-pr',
      '  requireAdr: false',
    ].join('\n');
    await job.fs.writeText('/repo/.genba/config.json', manifestJson);
    await job.fs.writeText('/repo/.genba/lines/standard.yml', lineYaml);

    const assignment = makeAssignment();
    assignment.job.cellId = 'once-deadbeef';
    assignment.job.stationId = 'gate';
    let claimed = false;

    await runCellLoop({
      ...job,
      cellId: 'once-deadbeef',
      resources: undefined,
      signal: abort.signal,
      clock: { now: () => 1_000, sleep: async () => undefined },
      log: () => undefined,
      api: {
        events: unused,
        request: async (_method, path) => {
          if (path === '/cells/claims') {
            if (!claimed) {
              claimed = true;
              return { code: 200, assignment };
            }
            abort.abort();
            return { code: 200, assignment: null };
          }
          return { code: 200 };
        },
      },
    });

    expect(specs).toHaveLength(1);
    expect(specs[0]!.env[SLOT_ENV]).toBe('0');
    expect(Number(specs[0]!.env[PORT_BASE_ENV])).toBeGreaterThanOrEqual(10_000);
    expect(specs[0]!.env[DB_NAME_ENV]).toBe('demo_app_slot_0');
  });
});
