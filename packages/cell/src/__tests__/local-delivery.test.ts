import { describe, expect, it, vi } from 'vitest';
import type { JobAssignment } from '@repo/contracts/jobs.contract';
import type { FsPort, LockPort } from '@repo/host/ports/fs.port';
import { DELIVER_STATION, ESCALATE_STATION } from '@repo/line/stations';
import type { RepoManifest } from '@repo/line/manifest';
import type { LineDefinition } from '@repo/line/line';
import type { JobContext } from '../runtime/context.ts';
import {
  runDeliverStation,
  runEscalation,
} from '../runtime/station-deliver.ts';
import { ensureWorktree, worktreePathOf } from '../runtime/worktree.ts';
import type { ForgePort } from '../ports/forge.port.ts';
import type { GitPort } from '../ports/git.port.ts';

vi.mock('../builtin/registry.ts', () => ({ BUILTIN_ROLES: {} }));

const REPO = '/repo';
const SLUG = 'add-login';
const BASE_SHA = 'a1b2c3d';
const HEAD_SHA = 'e4f5a6b';
const NOW = '2026-11-30T10:00:00.000Z';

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
});

const fakeFs = (): FsPort => ({
  readText: async () => '',
  writeText: async () => undefined,
  appendText: async () => undefined,
  remove: async () => undefined,
  removeDir: async () => undefined,
  exists: async () => false,
  list: async () => [],
  filesAt: async () => [],
  readStdin: async () => '',
});

const fakeGit = (overrides: Partial<GitPort> = {}): GitPort =>
  ({
    excludeLocally: async () => undefined,
    branchHead: async () => null,
    worktreeAdd: async () => undefined,
    worktreeAttach: async () => undefined,
    worktreeRemove: async () => undefined,
    baseRef: async (_cwd, base) => base,
    mergeBase: async () => BASE_SHA,
    commitCountSince: async () => 1,
    isClean: async () => true,
    commitAll: async () => undefined,
    commitsSince: async () => [],
    headSha: async () => HEAD_SHA,
    push: async () => undefined,
    addedPaths: async () => [],
    removeTracked: async () => false,
    ...overrides,
  }) as GitPort;

const fakeForge = () => {
  const publishPr = vi.fn(async () => ({
    url: 'https://example.invalid/pr/1',
    number: 1,
    warnings: [],
  }));
  const upsertAndonIssue = vi.fn(async () => ({
    url: 'https://example.invalid/issues/1',
    number: 2,
    warnings: [],
  }));
  const forgePort: Partial<ForgePort> = { publishPr, upsertAndonIssue };
  return {
    publishPr,
    upsertAndonIssue,
    port: forgePort as ForgePort,
  };
};

const lineFields: Partial<LineDefinition> = {
  name: 'standard',
  stations: [],
  deliver: {
    to: 'new-pr',
    commit: 'commit',
    report: 'report',
    requireAdr: false,
  },
};
const line = lineFields as LineDefinition;

const manifest = {
  memory: { enabled: true, dir: '.genba/memory', autoUpdate: false },
  git: { baseBranch: 'main' },
} as RepoManifest;

const jobOf = (
  stationId: string,
  overrides: Partial<JobContext> = {},
): JobContext =>
  ({
    cellId: 'once-1',
    repoRoot: REPO,
    assignment: assignmentOf(stationId),
    manifest,
    line,
    fs: fakeFs(),
    git: fakeGit(),
    rootLock: {} as LockPort,
    note: async () => undefined,
    ...overrides,
  }) as JobContext;

describe('local delivery', () => {
  it('keeps the order branch and skips push and PR when delivery is local', async () => {
    const forge = fakeForge();
    const removed = vi.fn(async () => undefined);
    const pushed = vi.fn(async () => undefined);
    const job = jobOf(DELIVER_STATION, {
      deliver: false,
      forgeOf: () => forge.port,
      git: fakeGit({ worktreeRemove: removed, push: pushed }),
    });

    const run = await runDeliverStation(job, {
      path: worktreePathOf(REPO, SLUG),
      branch: `genba/${SLUG}`,
      baseBranch: 'main',
      baseSha: BASE_SHA,
    });

    expect(run.outcome).toEqual({
      kind: 'passed',
      prUrl: undefined,
      prNumber: undefined,
    });
    expect(pushed).not.toHaveBeenCalled();
    expect(forge.publishPr).not.toHaveBeenCalled();
    expect(removed).toHaveBeenCalledTimes(1);
  });

  it('pushes and opens the PR when delivery is not turned off', async () => {
    const forge = fakeForge();
    const pushed = vi.fn(async () => undefined);
    const job = jobOf(DELIVER_STATION, {
      forgeOf: () => forge.port,
      git: fakeGit({ push: pushed }),
    });

    const run = await runDeliverStation(job, {
      path: worktreePathOf(REPO, SLUG),
      branch: `genba/${SLUG}`,
      baseBranch: 'main',
      baseSha: BASE_SHA,
    });

    expect(run.outcome).toMatchObject({
      kind: 'passed',
      prUrl: 'https://example.invalid/pr/1',
    });
    expect(pushed).toHaveBeenCalledTimes(1);
    expect(forge.publishPr).toHaveBeenCalledTimes(1);
  });

  it('escalates locally without a push, draft PR or Andon issue', async () => {
    const forge = fakeForge();
    const pushed = vi.fn(async () => undefined);
    const job = jobOf(ESCALATE_STATION, {
      deliver: false,
      forgeOf: () => forge.port,
      git: fakeGit({ push: pushed }),
    });

    const run = await runEscalation(job);

    expect(run.outcome).toEqual({
      kind: 'escalated',
      issueUrl: null,
      draftPrUrl: null,
      warning: null,
    });
    expect(pushed).not.toHaveBeenCalled();
    expect(forge.publishPr).not.toHaveBeenCalled();
    expect(forge.upsertAndonIssue).not.toHaveBeenCalled();
  });

  it('starts the order worktree from the given ref instead of the base branch', async () => {
    const worktreeAdd = vi.fn(async () => undefined);
    const job = jobOf(DELIVER_STATION, {
      baseRef: 'a1b2c3d',
      git: fakeGit({ worktreeAdd }),
    });

    const workspace = await ensureWorktree(job);

    expect(worktreeAdd).toHaveBeenCalledWith(
      REPO,
      worktreePathOf(REPO, SLUG),
      `genba/${SLUG}`,
      'a1b2c3d',
    );
    expect(workspace).toMatchObject({
      baseBranch: 'a1b2c3d',
      baseSha: BASE_SHA,
    });
  });
});
