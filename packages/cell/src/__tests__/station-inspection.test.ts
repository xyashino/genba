import type { InspectionStation } from '@repo/line/line';
import { parseRepoManifest } from '@repo/line/manifest';
import type { FsPort } from '@repo/host/ports/fs.port';
import type { RunHandle, RunnerPort, RunSpec } from '@repo/runners/runner.port';
import { describe, expect, it, vi } from 'vitest';
import type { GitPort } from '../ports/git.port.ts';
import { CellStopped } from '../runtime/context.ts';
import type { JobContext, Workspace } from '../runtime/context.ts';
import { runInspectionStation } from '../runtime/station-inspection.ts';

type FixtureOptions = {
  results: readonly ('timeout' | { exitCode: number; output?: string })[];
  abortAfterRun?: number;
};

const WORKSPACE: Workspace = {
  path: '/repo/worktree',
  branch: 'feat/test',
  baseBranch: 'main',
  baseSha: 'base123',
};

const unused = (name: string): never => {
  throw new Error(`unexpected call: ${name}`);
};

const stationOf = (
  overrides: Partial<InspectionStation> = {},
): InspectionStation => ({
  id: 'gate',
  kind: 'inspection',
  timeoutMs: 5_000,
  exec: ['bun test'],
  flakyRetries: 1,
  ...overrides,
});

const createFixture = (options: FixtureOptions) => {
  const files = new Map<string, string>();
  const events: string[] = [];
  const notes: Array<{ action: string; detail?: string }> = [];
  const controller = new AbortController();
  let runIndex = 0;

  const fs: FsPort = {
    exists: async (path) => files.has(path),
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
    removeDir: async () => unused('fs.removeDir'),
    list: async () => unused('fs.list'),
    filesAt: async () => unused('fs.filesAt'),
    readStdin: async () => unused('fs.readStdin'),
  };

  const git: GitPort = {
    currentBranch: async () => unused('git.currentBranch'),
    isClean: async () => true,
    status: async () => unused('git.status'),
    headSha: async () => 'abc1234',
    hasCommit: async () => unused('git.hasCommit'),
    remoteUrl: async () => unused('git.remoteUrl'),
    hasRemoteBranch: async () => unused('git.hasRemoteBranch'),
    hasAuthorIdentity: async () => unused('git.hasAuthorIdentity'),
    worktreeAdd: async () => unused('git.worktreeAdd'),
    worktreeRemove: async () => unused('git.worktreeRemove'),
    deleteBranch: async () => unused('git.deleteBranch'),
    excludeLocally: async () => unused('git.excludeLocally'),
    commit: async () => unused('git.commit'),
    removeTracked: async () => unused('git.removeTracked'),
    push: async () => unused('git.push'),
    resetHard: async () => unused('git.resetHard'),
    discardChanges: async () => {
      events.push('discardChanges');
    },
    baseRef: async () => unused('git.baseRef'),
    mergeBase: async () => unused('git.mergeBase'),
    mergeBaseOf: async () => unused('git.mergeBaseOf'),
    patchBetween: async () => unused('git.patchBetween'),
    statBetween: async () => unused('git.statBetween'),
    changedPaths: async () => unused('git.changedPaths'),
    addedPaths: async () => unused('git.addedPaths'),
    diffSince: async () => unused('git.diffSince'),
    commitCountSince: async () => unused('git.commitCountSince'),
    commitsSince: async () => unused('git.commitsSince'),
    commitAll: async () => {
      events.push('commitAll');
    },
    branchHead: async () => unused('git.branchHead'),
    worktreeAttach: async () => unused('git.worktreeAttach'),
    fetch: async () => unused('git.fetch'),
    rebase: async () => unused('git.rebase'),
    rebaseAbort: async () => unused('git.rebaseAbort'),
    isRebaseInProgress: async () => unused('git.isRebaseInProgress'),
    aheadBehind: async () => unused('git.aheadBehind'),
  };

  const runner: RunnerPort = {
    start: async (spec: RunSpec) => {
      const index = runIndex++;
      const step = options.results[index] ?? { exitCode: 0 };
      events.push(`run:${index}`);
      if (step !== 'timeout' && step.output !== undefined) {
        await fs.appendText(spec.logPath, `${step.output}\n`);
      }
      return { id: String(index), pid: index + 1, marker: spec.command };
    },
    wait: async (handle: RunHandle) => {
      const index = (handle.pid ?? 1) - 1;
      const step = options.results[index] ?? { exitCode: 0 };
      if (step === 'timeout') {
        return new Promise(() => undefined);
      }
      if (options.abortAfterRun === index) {
        controller.abort();
      }
      return { exitCode: step.exitCode };
    },
    abort: async () => true,
  };

  const job: JobContext = {
    cellId: 'cell-1',
    repoRoot: '/repo',
    selfCommand: ['genba'],
    fs,
    git,
    runner,
    catalog: {
      names: () => unused('catalog.names'),
      isInstalled: async () => unused('catalog.isInstalled'),
      runtimes: async () => unused('catalog.runtimes'),
      models: async () => unused('catalog.models'),
      supportsMode: () => unused('catalog.supportsMode'),
      restrictsReadMode: () => unused('catalog.restrictsReadMode'),
      authEnv: () => unused('catalog.authEnv'),
      commandLine: () => unused('catalog.commandLine'),
      interactiveLaunch: () => unused('catalog.interactiveLaunch'),
      parseOutput: () => unused('catalog.parseOutput'),
    },
    operator: {
      open: async () => unused('operator.open'),
      close: async () => unused('operator.close'),
    },
    rootLock: {
      withLock: async () => unused('rootLock.withLock'),
    },
    forgeOf: () => unused('forgeOf'),
    note: async (action, detail) => {
      notes.push({ action, detail });
    },
    trackRunner: async () => undefined,
    signal: controller.signal,
    assignment: {
      order: {
        id: 'o1',
        slug: 'test-order',
        title: 'Test order',
        body: '',
        line: 'standard',
        type: 'feat',
        priority: 'medium',
        status: 'running',
        parentSlug: null,
        planId: null,
        prUrl: null,
        prNumber: null,
        prOutcome: null,
        createdAt: '2026-12-20T00:00:00.000Z',
        updatedAt: '2026-12-20T00:00:00.000Z',
        startedAt: '2026-12-20T00:00:00.000Z',
        deliveredAt: null,
        mergedAt: null,
      },
      steps: [],
      jobs: [],
      parentBranch: null,
      freshWorktree: false,
      feedback: null,
      incident: null,
      job: {
        id: 'j1',
        orderId: 'o1',
        stepId: 's1',
        cellId: 'cell-1',
        stationId: 'gate',
        attempt: 1,
        status: 'running',
        runner: null,
        model: null,
        tier: null,
        durationMs: null,
        session: null,
        costUsd: null,
        usage: null,
        startedAt: '2026-12-20T00:00:00.000Z',
        finishedAt: null,
      },
    },
    manifest: parseRepoManifest({ project: 'test', baseBranch: 'main' }),
    line: {
      name: 'standard',
      description: 'test line',
      changeover: {},
      operators: {},
      stations: [stationOf()],
      deliver: { report: 'report.md', to: 'new-pr', requireAdr: false },
    },
  };

  return { job, files, events, notes, getRunCount: () => runIndex };
};

describe('runInspectionStation flakyRetries', () => {
  it('passes with flaky metadata when a command fails once and succeeds on retry', async () => {
    const fixture = createFixture({
      results: [
        { exitCode: 1, output: 'attempt 1 failed' },
        { exitCode: 0, output: 'attempt 2 passed' },
      ],
    });

    const result = await runInspectionStation(
      fixture.job,
      WORKSPACE,
      stationOf({ flakyRetries: 1 }),
    );

    expect(result.outcome).toEqual({
      kind: 'passed',
      summary: '1 check(s) passed',
      evidence: [
        {
          kind: 'check',
          name: 'bun test',
          commit: 'abc1234',
          flaky: true,
          retries: 1,
        },
      ],
    });
    expect(fixture.getRunCount()).toBe(2);
    expect(fixture.events).toEqual([
      'run:0',
      'discardChanges',
      'run:1',
      'discardChanges',
    ]);
    expect(fixture.notes).toContainEqual({
      action: 'gate retry',
      detail: 'bun test',
    });
    const log = [...fixture.files.values()][0] ?? '';
    expect(log).toContain('retry 1/1: bun test');
  });

  it('fails with gate.log tail containing both attempts when every attempt exits non-zero', async () => {
    const fixture = createFixture({
      results: [
        { exitCode: 2, output: 'first failure output' },
        { exitCode: 3, output: 'second failure output' },
      ],
    });

    const result = await runInspectionStation(
      fixture.job,
      WORKSPACE,
      stationOf({ flakyRetries: 1 }),
    );

    expect(fixture.getRunCount()).toBe(2);
    expect(result.outcome.kind).toBe('failed');
    if (result.outcome.kind === 'failed') {
      expect(result.outcome.feedback).toContain('exited 3');
      expect(result.outcome.feedback).toContain('first failure output');
      expect(result.outcome.feedback).toContain('second failure output');
      expect(result.outcome.feedback).toContain('retry 1/1: bun test');
    }
  });

  it('does not retry a timed-out check command', async () => {
    vi.useFakeTimers();
    try {
      const fixture = createFixture({
        results: ['timeout', { exitCode: 0 }],
      });

      const pending = runInspectionStation(
        fixture.job,
        WORKSPACE,
        stationOf({ timeoutMs: 50, flakyRetries: 2 }),
      );
      await vi.advanceTimersByTimeAsync(60);
      const result = await pending;

      expect(fixture.getRunCount()).toBe(1);
      expect(result.outcome.kind).toBe('failed');
      if (result.outcome.kind === 'failed') {
        expect(result.outcome.feedback).toContain('timed out');
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not retry an aborted check command', async () => {
    const fixture = createFixture({
      results: [
        { exitCode: 1, output: 'aborted failure' },
        { exitCode: 0, output: 'should not run' },
      ],
      abortAfterRun: 0,
    });

    await expect(
      runInspectionStation(
        fixture.job,
        WORKSPACE,
        stationOf({ flakyRetries: 2 }),
      ),
    ).rejects.toBeInstanceOf(CellStopped);

    expect(fixture.getRunCount()).toBe(1);
    expect(fixture.notes.some((note) => note.action === 'gate retry')).toBe(
      false,
    );
  });
});
