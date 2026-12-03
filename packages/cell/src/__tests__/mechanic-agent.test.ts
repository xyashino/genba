import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { JobAssignment } from '@repo/contracts/jobs.contract';
import { createNodeFs } from '@repo/host/fs/node-fs';
import { createProcessAdapter } from '@repo/host/process/spawn';
import { parseLine } from '@repo/line/line';
import { parseRepoManifest } from '@repo/line/manifest';
import { createGitAdapter } from '../adapters/git/git.ts';
import { createRunnerCatalog } from '../adapters/runners/catalog.ts';
import type { RunSpec } from '../ports/runner.port.ts';
import type { CellDeps, JobContext, Workspace } from '../runtime/context.ts';
import { runMechanicStation } from '../runtime/station-mechanic.ts';
import { tempDir } from './support/stub-bin.ts';

const LINE = `name: standard
description: Build behind quality gate
operators:
  builder:
    profile: builder
    runner: claude
    model: haiku
    timeout: 60m
    permission: write
stations:
  - id: build
    kind: operator
    operator: builder
deliver:
  commit: build.commit
  report: build.report
`;

const LINE_WITH_MECHANIC = `${LINE}mechanic:
  profile: mechanic
  runner: claude
  model: haiku
  timeout: 5m
  permission: read
`;

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();

const repoWithCommit = (): string => {
  const repo = tempDir('mechanic-repo');
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'config', 'user.name', 'Genba Test');
  git(repo, 'config', 'user.email', 'genba-test@example.invalid');
  writeFileSync(join(repo, 'README.md'), 'demo\n');
  git(repo, 'add', 'README.md');
  git(repo, 'commit', '-q', '-m', 'chore(repo): seed');
  return repo;
};

const unused = (): never => {
  throw new Error('not used by the mechanic station');
};

const ASSIGNMENT: JobAssignment = {
  job: {
    id: 'job-1',
    orderId: 'order-1',
    stepId: 'step-1',
    cellId: 'cell-1',
    stationId: 'mechanic',
    attempt: 1,
    status: 'running',
    runner: null,
    model: null,
    tier: null,
    durationMs: null,
    session: null,
    costUsd: null,
    usage: null,
    startedAt: '2026-11-30T00:00:00.000Z',
    finishedAt: null,
  },
  order: {
    id: 'order-1',
    slug: 'demo-order',
    title: 'Demo order',
    body: 'Do the demo.',
    line: 'standard',
    priority: 'medium',
    status: 'running',
    parentSlug: null,
    planId: null,
    prUrl: null,
    prNumber: null,
    prOutcome: null,
    createdAt: '2026-11-30T00:00:00.000Z',
    updatedAt: '2026-11-30T00:00:00.000Z',
    startedAt: null,
    deliveredAt: null,
    mergedAt: null,
  },
  steps: [],
  jobs: [],
  parentBranch: null,
  freshWorktree: false,
  feedback: null,
  incident: {
    id: 'incident-1',
    reason: 'env_error',
    stationId: 'build',
    summary: 'tests failed',
    diagnosis: null,
  },
};

const manifestWith = (model?: string) =>
  parseRepoManifest({
    project: 'demo',
    ...(model
      ? {
          mechanic: {
            profile: 'mechanic',
            runner: 'claude',
            model,
            permission: 'read',
          },
        }
      : {}),
  });

// Runs the mechanic station and returns the command the runner was asked to start.
const startedBy = async (
  line: string,
  manifest: ReturnType<typeof manifestWith>,
): Promise<RunSpec> => {
  const repo = repoWithCommit();
  const started: RunSpec[] = [];
  const deps: CellDeps = {
    cellId: 'cell-1',
    repoRoot: repo,
    selfCommand: ['genba'],
    git: createGitAdapter(createProcessAdapter()),
    fs: createNodeFs(),
    runner: {
      start: async (spec) => {
        started.push(spec);
        return { id: 'run-1' };
      },
      abort: async () => true,
      wait: async () => ({ exitCode: 0 }),
    },
    // CI has no runner CLIs on PATH, and the fake runner never starts one.
    catalog: createRunnerCatalog(async () => true),
    operator: {
      open: async () => ({ url: 'http://127.0.0.1:0', token: 't', env: {} }),
      close: async () => {},
    },
    rootLock: { withLock: unused },
    forgeOf: unused,
    note: async () => {},
    trackRunner: async () => {},
    signal: new AbortController().signal,
  };
  const workspace: Workspace = {
    path: repo,
    branch: 'genba/demo-order',
    baseBranch: 'main',
    baseSha: git(repo, 'rev-parse', 'HEAD'),
  };
  const job: JobContext = {
    ...deps,
    assignment: ASSIGNMENT,
    manifest,
    line: parseLine(line),
  };

  await runMechanicStation(job, workspace);

  expect(started).toHaveLength(1);
  return started[0]!;
};

describe('Mechanic agent', () => {
  it('inherits the repo config mechanic when the line omits it', async () => {
    const spec = await startedBy(LINE, manifestWith('opus'));

    expect(spec.args).toEqual(expect.arrayContaining(['--model', 'opus']));
  });

  it('uses the default mechanic when the config omits it', async () => {
    const spec = await startedBy(LINE, manifestWith());

    expect(spec.args).toEqual(expect.arrayContaining(['--model', 'sonnet']));
  });

  it('prefers the mechanic a line sets over the repo config', async () => {
    const spec = await startedBy(LINE_WITH_MECHANIC, manifestWith('opus'));

    expect(spec.args).toEqual(expect.arrayContaining(['--model', 'haiku']));
  });
});
