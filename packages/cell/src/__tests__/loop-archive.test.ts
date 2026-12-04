import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { JobAssignment } from '@repo/contracts/jobs.contract';
import type { FsPort, LockPort } from '@repo/host/ports/fs.port';
import {
  runDirOf,
  runFailuresPathOf,
  runSummaryPathOf,
} from '@repo/line/cells';
import { CELL_DIR } from '@repo/line/runtime-paths';
import { ESCALATE_STATION } from '@repo/line/stations';
import { createRunnerCatalog } from '../adapters/runners/catalog.ts';
import { runCellLoop } from '../runtime/loop.ts';
import { CellStopped } from '../runtime/context.ts';
import { runEscalation } from '../runtime/station-deliver.ts';
import { WORKTREE_LOG, worktreePathOf } from '../runtime/worktree.ts';
import type { GitPort } from '../ports/git.port.ts';
import type { LoopbackApiPort } from '../ports/loopback-api.port.ts';
import type { RunnerPort } from '../ports/runner.port.ts';
import type { OperatorEndpointPort } from '../ports/operator.port.ts';
import type { ForgePort } from '../ports/forge.port.ts';

// Vitest cannot load the `ROLE.md` text imports of the registry; this loop never reads built-in roles.
vi.mock('../builtin/registry.ts', () => ({ BUILTIN_ROLES: {} }));

vi.mock('../runtime/station-deliver.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../runtime/station-deliver.ts')>()),
  runEscalation: vi.fn(),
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

const fakeFs = (seed: Record<string, string>) => {
  const files = new Map(Object.entries(seed));
  const port: FsPort = {
    readText: async (path) => {
      const text = files.get(path);
      if (text === undefined) throw new Error(`no file ${path}`);
      return text;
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
    removeDir: unusedPort,
    exists: async (path) => files.has(path),
    list: unusedPort,
    filesAt: async (path) =>
      [...files.keys()]
        .filter((file) => file === path || file.startsWith(`${path}/`))
        .sort(),
    readStdin: unusedPort,
  };
  return { port, files };
};

// Runs the loop until it has claimed the one job and found the queue empty.
const runOneJob = async (
  fs: FsPort,
  stop: AbortController,
): Promise<string[]> => {
  const requests: string[] = [];
  let claimed = false;
  const api: LoopbackApiPort = {
    request: async (method, path) => {
      requests.push(`${method} ${path}`);
      if (path !== '/cells/claims') return { code: 200 };
      if (claimed) {
        stop.abort();
        return { code: 200, assignment: null };
      }
      claimed = true;
      return { code: 200, assignment };
    },
    events: unusedPort,
  };
  await runCellLoop({
    cellId: 'cell-1',
    repoRoot: REPO,
    selfCommand: [],
    git: {} as GitPort,
    fs,
    runner: {} as RunnerPort,
    catalog: createRunnerCatalog(async () => false),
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
    expect(requests).toEqual(['POST /cells/claims']);
  });
});
