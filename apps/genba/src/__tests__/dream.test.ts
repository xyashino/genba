import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PrOutcome } from '@repo/contracts/enums';
import { createNodeFs } from '@repo/host/fs/node-fs';
import { createProcessAdapter } from '@repo/host/process/spawn';
import { orderRunsDirOf, runSummaryPathOf } from '@repo/line/cells';
import type { ParsedOrder } from '@repo/line/order';
import { formatRunSummary } from '@repo/line/memory';
import { runDream } from '../cli/commands/dream.ts';
import type { CliDeps } from '../cli/context.ts';

const tempDirs: string[] = [];

const makeRepo = (everyMerged = 2): string => {
  const dir = mkdtempSync(join(tmpdir(), 'genba-dream-'));
  tempDirs.push(dir);
  mkdirSync(join(dir, '.genba'), { recursive: true });
  writeFileSync(
    join(dir, '.genba/config.json'),
    JSON.stringify({
      project: 'demo',
      dream: { everyMerged },
    }),
  );
  return dir;
};

const writeRun = (
  repo: string,
  orderId: string,
  slug: string,
  prNumber?: number,
): void => {
  const path = join(repo, runSummaryPathOf(orderId));
  mkdirSync(join(repo, orderRunsDirOf(orderId)), { recursive: true });
  writeFileSync(
    path,
    formatRunSummary({
      orderId,
      slug,
      title: `Task ${slug}`,
      line: 'standard',
      outcome: 'delivered',
      ...(prNumber !== undefined
        ? { prNumber, prUrl: `https://github.com/org/repo/pull/${prNumber}` }
        : {}),
      recordedAt: '2026-11-29T20:00:00.000Z',
      stations: [{ stationId: 'build', status: 'passed', attemptsUsed: 1 }],
      notes: [],
    }),
  );
};

const depsOf = (
  repo: string,
  prStates: Record<number, PrOutcome>,
  outputs: string[],
): CliDeps => ({
  cwd: repo,
  port: 7072,
  selfCommand: ['genba'],
  buildCommit: null,
  sourceDir: null,
  binaryPath: process.execPath,
  fs: createNodeFs(),
  readTextIfPresent: () => undefined,
  git: {} as CliDeps['git'],
  process: {
    ...createProcessAdapter(),
    run: async (_cmd, args) => {
      if (args.includes('--git-common-dir')) {
        return { exitCode: 0, stdout: `${join(repo, '.git')}\n`, stderr: '' };
      }
      if (args.includes('--short')) {
        return { exitCode: 0, stdout: 'abc1234\n', stderr: '' };
      }
      return { exitCode: 0, stdout: '', stderr: '' };
    },
  },
  catalog: {} as CliDeps['catalog'],
  forgeOf: () => ({
    publishPr: vi.fn(),
    upsertAndonIssue: vi.fn(),
    checkAuth: async () => true,
    getPrStatus: async (_cwd, prNumber) => prStates[prNumber] ?? 'open',
    getPrChecks: async () => [],
  }),
  out: (line) => outputs.push(line),
  err: vi.fn(),
});

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('genba dream', () => {
  it('clears closed MR runs immediately and waits when merged count is below threshold', async () => {
    const repo = makeRepo(2);
    writeRun(repo, 'ord-closed', 'abandoned-work', 10);
    writeRun(repo, 'ord-open', 'in-review', 11);
    writeRun(repo, 'ord-merged', 'shipped-one', 12);
    const outputs: string[] = [];
    const execute = vi.fn(async () => 0);

    const code = await runDream(
      depsOf(repo, { 10: 'closed', 11: 'open', 12: 'merged' }, outputs),
      { now: false, dryRun: false, json: true },
      execute,
    );

    expect(code).toBe(0);
    expect(execute).not.toHaveBeenCalled();
    expect(existsSync(join(repo, orderRunsDirOf('ord-closed')))).toBe(false);
    expect(existsSync(join(repo, orderRunsDirOf('ord-open')))).toBe(true);
    expect(existsSync(join(repo, orderRunsDirOf('ord-merged')))).toBe(true);
    expect(JSON.parse(outputs[0]!)).toMatchObject({
      merged: ['ord-merged'],
      open: ['ord-open'],
      cleanedClosed: ['ord-closed'],
      consolidated: false,
    });
  });

  it('consolidates merged runs into dream order and clears them once PR succeeds', async () => {
    const repo = makeRepo(2);
    writeRun(repo, 'ord-1', 'first-pr', 21);
    writeRun(repo, 'ord-2', 'second-pr', 22);
    writeRun(repo, 'ord-open', 'still-open', 23);
    const outputs: string[] = [];
    let capturedOrder: ParsedOrder | undefined;
    const execute = vi.fn(async (_deps: CliDeps, order: ParsedOrder) => {
      capturedOrder = order;
      return 0;
    });

    const code = await runDream(
      depsOf(repo, { 21: 'merged', 22: 'merged', 23: 'open' }, outputs),
      { now: false, dryRun: false, json: true },
      execute,
    );

    expect(code).toBe(0);
    expect(execute).toHaveBeenCalledTimes(1);
    expect(capturedOrder?.line).toBe('dream');
    expect(capturedOrder?.body).toContain('first-pr (PR #21)');
    expect(capturedOrder?.body).toContain('second-pr (PR #22)');
    expect(existsSync(join(repo, orderRunsDirOf('ord-1')))).toBe(false);
    expect(existsSync(join(repo, orderRunsDirOf('ord-2')))).toBe(false);
    expect(existsSync(join(repo, orderRunsDirOf('ord-open')))).toBe(true);
  });

  it('keeps merged local runs when dream consolidation fails', async () => {
    const repo = makeRepo(1);
    writeRun(repo, 'ord-1', 'first-pr', 31);
    const outputs: string[] = [];
    const execute = vi.fn(async () => 1);

    const code = await runDream(
      depsOf(repo, { 31: 'merged' }, outputs),
      { now: true, dryRun: false, json: true },
      execute,
    );

    expect(code).toBe(1);
    expect(existsSync(join(repo, orderRunsDirOf('ord-1')))).toBe(true);
  });

  it('does not delete or execute anything in dry-run mode', async () => {
    const repo = makeRepo(1);
    writeRun(repo, 'ord-closed', 'closed-pr', 40);
    writeRun(repo, 'ord-merged', 'merged-pr', 41);
    const outputs: string[] = [];
    const execute = vi.fn(async () => 0);

    const code = await runDream(
      depsOf(repo, { 40: 'closed', 41: 'merged' }, outputs),
      { now: true, dryRun: true, json: true },
      execute,
    );

    expect(code).toBe(0);
    expect(execute).not.toHaveBeenCalled();
    expect(existsSync(join(repo, orderRunsDirOf('ord-closed')))).toBe(true);
    expect(existsSync(join(repo, orderRunsDirOf('ord-merged')))).toBe(true);
  });
});
