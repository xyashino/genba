import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { JobAssignment } from '@repo/contracts/jobs.contract';
import type { FsPort, LockPort } from '@repo/host/ports/fs.port';
import {
  runDirOf,
  runFailuresPathOf,
  runSummaryPathOf,
  timelinePathOf,
} from '@repo/line/cells';
import { CELL_DIR } from '@repo/line/runtime-paths';
import { DELIVER_STATION, ESCALATE_STATION } from '@repo/line/stations';
import { runCellLoop } from '../runtime/loop.ts';
import { CellStopped } from '../runtime/context.ts';
import {
  runDeliverStation,
  runEscalation,
} from '../runtime/station-deliver.ts';
import { WORKTREE_LOG, worktreePathOf } from '../runtime/worktree.ts';
import type { GitPort } from '../ports/git.port.ts';
import type { LoopbackApiPort } from '../ports/loopback-api.port.ts';
import type { RunnerCatalogPort, RunnerPort } from '@repo/runners/runner.port';
import type { OperatorEndpointPort } from '../ports/operator.port.ts';
import type { ForgePort } from '../ports/forge.port.ts';

// Vitest cannot load the `ROLE.md` text imports of the registry; this loop never reads built-in roles.
vi.mock('../builtin/registry.ts', () => ({ BUILTIN_ROLES: {} }));

vi.mock('../runtime/station-deliver.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../runtime/station-deliver.ts')>()),
  runDeliverStation: vi.fn(),
  runEscalation: vi.fn(),
}));

vi.mock('../runtime/worktree.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../runtime/worktree.ts')>()),
  ensureWorktree: vi.fn(async () => ({
    path: join(REPO, '.worktrees', SLUG),
    branch: `feat/${SLUG}`,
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

const REPO = '/repo';
const SLUG = 'add-login';
const ORDER_ID = 'order-1';
const JOB_ID = 'job-1';
const NOW = '2026-11-30T10:00:00.000Z';

const assignment: JobAssignment = {
  job: {
    id: JOB_ID,
    orderId: ORDER_ID,
    stepId: 'step-escalate',
    cellId: 'cell-1',
    stationId: ESCALATE_STATION,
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
    id: ORDER_ID,
    slug: SLUG,
    title: 'Add login',
    body: 'Build the login form',
    line: 'default',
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

const unusedPort = (): never => {
  throw new Error('not used by this test');
};

const fakeFs = (seed: Record<string, string>, unreadable: string[] = []) => {
  const files = new Map(Object.entries(seed));
  const modes = new Map<string, number | undefined>();
  const blocked = new Set(unreadable);
  const port: FsPort = {
    readText: async (path) => {
      if (blocked.has(path)) throw new Error(`permission denied ${path}`);
      const text = files.get(path);
      if (text === undefined) throw new Error(`no file ${path}`);
      return text;
    },
    writeText: async (path, text, mode) => {
      files.set(path, text);
      modes.set(path, mode);
    },
    appendText: async (path, text) => {
      files.set(path, `${files.get(path) ?? ''}${text}`);
    },
    remove: async (path) => {
      files.delete(path);
    },
    removeDir: unusedPort,
    exists: async (path) => files.has(path),
    list: unusedPort,
    filesAt: async (path) =>
      [...files.keys()]
        .filter((file) => file === path || file.startsWith(`${path}/`))
        .sort(),
    readStdin: unusedPort,
  };
  return { port, files, modes };
};

const runOneJob = async (
  fs: FsPort,
  stop: AbortController,
  options?: {
    stationId?: string;
    runner?: RunnerPort;
  },
): Promise<string[]> => {
  const requests: string[] = [];
  let claimed = false;
  const claimedAssignment: JobAssignment =
    options?.stationId === undefined
      ? assignment
      : {
          ...assignment,
          job: { ...assignment.job, stationId: options.stationId },
        };
  const api: LoopbackApiPort = {
    request: async (method, path) => {
      requests.push(`${method} ${path}`);
      if (path !== '/cells/claims') return { code: 200 };
      if (claimed) {
        stop.abort();
        return { code: 200, assignment: null };
      }
      claimed = true;
      return { code: 200, assignment: claimedAssignment };
    },
    events: unusedPort,
  };
  await runCellLoop({
    cellId: 'cell-1',
    repoRoot: REPO,
    selfCommand: [],
    git: {} as GitPort,
    fs,
    runner: options?.runner ?? ({} as RunnerPort),
    catalog: {} as RunnerCatalogPort,
    operator: {} as OperatorEndpointPort,
    rootLock: {} as LockPort,
    forgeOf: (): ForgePort => unusedPort(),
    trackRunner: async () => undefined,
    signal: stop.signal,
    api,
    clock: { now: () => Date.parse(NOW), sleep: async () => undefined },
    log: () => undefined,
  });
  return requests;
};

describe('cell loop run archive', () => {
  it('lists earlier failures in the summary of an escalated run', async () => {
    const { port: fs, files } = fakeFs({
      [join(REPO, runFailuresPathOf(ORDER_ID))]:
        'quality-gate attempt 1 failed: check `bun test` exited 1\n',
    });
    vi.mocked(runEscalation).mockResolvedValue({
      outcome: {
        kind: 'escalated',
        issueUrl: null,
        draftPrUrl: null,
        warning: null,
      },
    });

    await runOneJob(fs, new AbortController());

    expect(files.get(join(REPO, runSummaryPathOf(ORDER_ID)))).toContain(
      '- quality-gate attempt 1 failed: check `bun test` exited 1',
    );
    expect(files.get(join(REPO, runSummaryPathOf(ORDER_ID)))).toContain(
      '## Order\n\n> Build the login form',
    );
  });

  it('records why a failed attempt failed, without its secrets', async () => {
    const { port: fs, files } = fakeFs({});
    vi.mocked(runEscalation).mockResolvedValue({
      outcome: {
        kind: 'failed',
        feedback: `push refused\nfor ghp_${'a'.repeat(36)}`,
      },
    });

    await runOneJob(fs, new AbortController());

    expect(files.get(join(REPO, runFailuresPathOf(ORDER_ID)))).toBe(
      'escalate attempt 1 failed: push refused for [redacted GitHub token]\n',
    );
  });

  it('keeps partial station logs and reports nothing when a job is aborted mid-run', async () => {
    const cellDir = join(worktreePathOf(REPO, SLUG), CELL_DIR);
    const stationDir = join(cellDir, ESCALATE_STATION);
    const { port: fs, files } = fakeFs({
      [join(stationDir, 'prompt.md')]: 'write the andon note',
      [join(stationDir, 'step.log')]: 'partial output before the stop',
      [join(stationDir, 'launch.sh')]: 'operator pane launcher',
      [join(cellDir, WORKTREE_LOG)]: 'worktree hook output',
    });
    const stop = new AbortController();
    vi.mocked(runEscalation).mockImplementation(async () => {
      stop.abort();
      throw new CellStopped();
    });

    const requests = await runOneJob(fs, stop);

    const target = join(REPO, runDirOf(ORDER_ID, ESCALATE_STATION, JOB_ID));
    expect(files.get(join(target, 'prompt.md'))).toBe('write the andon note');
    expect(files.get(join(target, 'step.log'))).toBe(
      'partial output before the stop',
    );
    expect(files.get(join(target, WORKTREE_LOG))).toBe('worktree hook output');
    expect(files.has(join(target, 'launch.sh'))).toBe(false);
    expect(files.has(join(target, 'error.txt'))).toBe(false);
    expect(requests).toEqual(['POST /cells/claims']);
  });

  it('keeps archiving remaining files and records a note when one file cannot be read', async () => {
    const cellDir = join(worktreePathOf(REPO, SLUG), CELL_DIR);
    const stationDir = join(cellDir, ESCALATE_STATION);
    const broken = join(stationDir, 'broken.log');
    const token = `ghp_${'b'.repeat(36)}`;
    const {
      port: fs,
      files,
      modes,
    } = fakeFs(
      {
        [broken]: 'unreadable',
        [join(stationDir, 'prompt.md')]: `prompt with ${token}`,
        [join(stationDir, 'launch.sh')]: 'operator pane launcher',
        [join(cellDir, WORKTREE_LOG)]: 'worktree hook output',
      },
      [broken],
    );
    vi.mocked(runEscalation).mockResolvedValue({
      outcome: {
        kind: 'passed',
        summary: 'ok',
      },
    });

    await runOneJob(fs, new AbortController());

    const target = join(REPO, runDirOf(ORDER_ID, ESCALATE_STATION, JOB_ID));
    expect(files.get(join(target, 'prompt.md'))).toBe(
      'prompt with [redacted GitHub token]',
    );
    expect(modes.get(join(target, 'prompt.md'))).toBe(0o600);
    expect(files.get(join(target, WORKTREE_LOG))).toBe('worktree hook output');
    expect(files.has(join(target, 'broken.log'))).toBe(false);
    expect(files.has(join(target, 'launch.sh'))).toBe(false);
    const timeline = files.get(join(REPO, timelinePathOf('cell-1'))) ?? '';
    expect(timeline).toContain('archive failed');
    expect(timeline).toContain('broken.log');
  });

  it('archives remaining files and a redacted error.txt when a job throws unexpectedly', async () => {
    const cellDir = join(worktreePathOf(REPO, SLUG), CELL_DIR);
    const stationDir = join(cellDir, ESCALATE_STATION);
    const token = `ghp_${'c'.repeat(36)}`;
    const {
      port: fs,
      files,
      modes,
    } = fakeFs({
      [join(stationDir, 'prompt.md')]: 'write the andon note',
      [join(cellDir, WORKTREE_LOG)]: 'worktree hook output',
    });
    vi.mocked(runEscalation).mockRejectedValue(
      new Error(`unexpected crash for ${token}`),
    );

    await runOneJob(fs, new AbortController());

    const target = join(REPO, runDirOf(ORDER_ID, ESCALATE_STATION, JOB_ID));
    expect(files.get(join(target, 'prompt.md'))).toBe('write the andon note');
    expect(files.get(join(target, WORKTREE_LOG))).toBe('worktree hook output');
    expect(files.get(join(target, 'error.txt'))).toBe(
      'unexpected crash for [redacted GitHub token]\n',
    );
    expect(modes.get(join(target, 'error.txt'))).toBe(0o600);
  });

  it('writes a redacted error.txt when aborted with an error message', async () => {
    const cellDir = join(worktreePathOf(REPO, SLUG), CELL_DIR);
    const stationDir = join(cellDir, ESCALATE_STATION);
    const token = `ghp_${'d'.repeat(36)}`;
    const {
      port: fs,
      files,
      modes,
    } = fakeFs({
      [join(stationDir, 'prompt.md')]: 'write the andon note',
    });
    const stop = new AbortController();
    vi.mocked(runEscalation).mockImplementation(async () => {
      stop.abort();
      throw new CellStopped(`stopped with ${token}`);
    });

    await runOneJob(fs, stop);

    const target = join(REPO, runDirOf(ORDER_ID, ESCALATE_STATION, JOB_ID));
    expect(files.get(join(target, 'error.txt'))).toBe(
      'stopped with [redacted GitHub token]\n',
    );
    expect(modes.get(join(target, 'error.txt'))).toBe(0o600);
  });

  it('does not fail archiving when step.log or gate.log disappears during archive', async () => {
    const cellDir = join(worktreePathOf(REPO, SLUG), CELL_DIR);
    const stationDir = join(cellDir, ESCALATE_STATION);
    const { port: fs, files } = fakeFs({
      [join(stationDir, 'prompt.md')]: 'write the andon note',
    });
    const originalFilesAt = fs.filesAt;
    fs.filesAt = async (path) => {
      const listed = await originalFilesAt(path);
      return path === stationDir
        ? [
            ...listed,
            join(stationDir, 'step.log'),
            join(stationDir, 'gate.log'),
          ]
        : listed;
    };
    vi.mocked(runEscalation).mockResolvedValue({
      outcome: { kind: 'passed', summary: 'ok' },
    });

    await runOneJob(fs, new AbortController());

    const target = join(REPO, runDirOf(ORDER_ID, ESCALATE_STATION, JOB_ID));
    expect(files.get(join(target, 'prompt.md'))).toBe('write the andon note');
    const timeline = files.get(join(REPO, timelinePathOf('cell-1'))) ?? '';
    expect(timeline).not.toContain('archive failed');
  });

  it('closes the finished tab after archiving when deliver passes', async () => {
    const cellDir = join(worktreePathOf(REPO, SLUG), CELL_DIR);
    const stationDir = join(cellDir, DELIVER_STATION);
    const { port: fs, files } = fakeFs({
      [join(stationDir, 'prompt.md')]: 'deliver notes',
    });
    const events: string[] = [];
    const originalWriteText = fs.writeText;
    fs.writeText = async (path, text, mode) => {
      if (path.endsWith('prompt.md')) events.push('archive');
      await originalWriteText(path, text, mode);
    };
    const runner: RunnerPort = {
      start: unusedPort,
      abort: unusedPort,
      wait: unusedPort,
      closeFinished: vi.fn(async () => {
        events.push('closeFinished');
      }),
    };
    vi.mocked(runDeliverStation).mockResolvedValue({
      outcome: { kind: 'passed', prUrl: 'https://example.com/pr/1' },
    });

    const requests = await runOneJob(fs, new AbortController(), {
      stationId: DELIVER_STATION,
      runner,
    });

    expect(events).toEqual(['archive', 'closeFinished']);
    expect(requests).toContain(`POST /jobs/${JOB_ID}/complete`);
    expect(
      files.get(
        join(REPO, runDirOf(ORDER_ID, DELIVER_STATION, JOB_ID), 'prompt.md'),
      ),
    ).toBe('deliver notes');
  });

  it('keeps the finished tab open when deliver fails or an order escalates', async () => {
    const { port: fs } = fakeFs({});
    const closeFinished = vi.fn(async () => undefined);
    const runner: RunnerPort = {
      start: unusedPort,
      abort: unusedPort,
      wait: unusedPort,
      closeFinished,
    };

    vi.mocked(runDeliverStation).mockResolvedValue({
      outcome: { kind: 'failed', feedback: 'push rejected' },
    });
    await runOneJob(fs, new AbortController(), {
      stationId: DELIVER_STATION,
      runner,
    });

    vi.mocked(runEscalation).mockResolvedValue({
      outcome: {
        kind: 'escalated',
        issueUrl: null,
        draftPrUrl: null,
        warning: null,
      },
    });
    await runOneJob(fs, new AbortController(), {
      stationId: ESCALATE_STATION,
      runner,
    });

    expect(closeFinished).not.toHaveBeenCalled();
  });

  it('notes a warning and finishes delivery when closeFinished rejects', async () => {
    const { port: fs, files } = fakeFs({});
    const runner: RunnerPort = {
      start: unusedPort,
      abort: unusedPort,
      wait: unusedPort,
      closeFinished: vi.fn(async () => {
        throw new Error('herdr tab close failed');
      }),
    };
    vi.mocked(runDeliverStation).mockResolvedValue({
      outcome: { kind: 'passed', prUrl: 'https://example.com/pr/2' },
    });

    const requests = await runOneJob(fs, new AbortController(), {
      stationId: DELIVER_STATION,
      runner,
    });

    expect(requests).toContain(`POST /jobs/${JOB_ID}/complete`);
    const timeline = files.get(join(REPO, timelinePathOf('cell-1'))) ?? '';
    expect(timeline).toContain('tab close failed');
    expect(timeline).toContain('herdr tab close failed');
  });
});
