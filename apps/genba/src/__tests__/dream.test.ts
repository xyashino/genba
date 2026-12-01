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
import type { RunSummary } from '@repo/line/memory';
import { runDream } from '../cli/commands/dream.ts';
import type { ExecuteDreamOrder } from '../cli/commands/dream.ts';
import type { CliDeps } from '../cli/context.ts';

const tempDirs: string[] = [];

const makeRepo = (everyMerged = 2, keepRunsDays = 0): string => {
  const dir = mkdtempSync(join(tmpdir(), 'genba-dream-'));
  tempDirs.push(dir);
  mkdirSync(join(dir, '.genba'), { recursive: true });
  writeFileSync(
    join(dir, '.genba/config.json'),
    JSON.stringify({
      project: 'demo',
      dream: { everyMerged, keepRunsDays },
    }),
  );
  return dir;
};

const writeRun = (
  repo: string,
  orderId: string,
  slug: string,
  prNumber?: number,
  extra: Partial<RunSummary> = {},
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
      ...extra,
    }),
  );
};

const depsOf = (
  repo: string,
  prStates: Record<number, PrOutcome>,
  outputs: string[],
  missingOnBranch: readonly string[] = [],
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
      if (
        args.includes('cat-file') &&
        missingOnBranch.some((id) => args.at(-1)?.includes(id))
      ) {
        return { exitCode: 128, stdout: '', stderr: '' };
      }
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

const dreamOpening = (repo: string, prNumber: number) =>
  vi.fn(async (_deps: CliDeps, order: ParsedOrder) => {
    writeRun(repo, 'ord-dream', order.slug, prNumber, { line: 'dream' });
    return 0;
  });

const dream = async (
  repo: string,
  prStates: Record<number, PrOutcome>,
  execute: ReturnType<typeof dreamOpening>,
  missingOnBranch: readonly string[] = [],
) => {
  const outputs: string[] = [];
  await runDream(
    depsOf(repo, prStates, outputs, missingOnBranch),
    { now: false, dryRun: false, json: true },
    execute,
  );
  return JSON.parse(outputs[0]!) as {
    ready: string[];
    consolidating: string[];
    consolidatedRuns: string[];
    expired: string[];
  };
};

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
      ready: ['ord-merged'],
      open: ['ord-open'],
      cleanedClosed: ['ord-closed'],
      consolidated: false,
    });
  });

  it('keeps consolidated runs until the memory PR merges and retention ends', async () => {
    const repo = makeRepo(2);
    writeRun(repo, 'ord-1', 'first-pr', 21);
    writeRun(repo, 'ord-2', 'second-pr', 22);
    const execute = dreamOpening(repo, 90);
    const states: Record<number, PrOutcome> = { 21: 'merged', 22: 'merged' };

    const first = await dream(repo, { ...states, 90: 'open' }, execute);
    const whileOpen = await dream(repo, { ...states, 90: 'open' }, execute);

    expect(first.consolidatedRuns).toEqual(['ord-1', 'ord-2']);
    expect(whileOpen.consolidating).toEqual(['ord-1', 'ord-2']);
    expect(execute).toHaveBeenCalledTimes(1);
    expect(execute.mock.calls[0]![1].body).toContain('first-pr (PR #21)');
    expect(execute.mock.calls[0]![1].body).toContain(
      '`.genba/memory/sessions/ord-2.md`',
    );
    expect(existsSync(join(repo, orderRunsDirOf('ord-1')))).toBe(true);

    const merged = await dream(repo, { ...states, 90: 'merged' }, execute);

    expect(merged.expired).toEqual(
      expect.arrayContaining(['ord-1', 'ord-2', 'ord-dream']),
    );
    expect(existsSync(join(repo, orderRunsDirOf('ord-1')))).toBe(false);
  });

  it('keeps full logs of merged memory within the retention days', async () => {
    const repo = makeRepo(1, 30);
    writeRun(repo, 'ord-1', 'first-pr', 21, {
      recordedAt: new Date().toISOString(),
    });
    const execute = dreamOpening(repo, 90);
    await dream(repo, { 21: 'merged' }, execute);

    const report = await dream(repo, { 21: 'merged', 90: 'merged' }, execute);

    expect(report.ready).toEqual([]);
    expect(existsSync(join(repo, orderRunsDirOf('ord-1')))).toBe(true);
  });

  it('takes the runs again when the memory PR closes unmerged', async () => {
    const repo = makeRepo(1);
    writeRun(repo, 'ord-1', 'first-pr', 21);
    const execute = dreamOpening(repo, 90);
    await dream(repo, { 21: 'merged', 90: 'open' }, execute);

    await dream(repo, { 21: 'merged', 90: 'closed' }, execute);

    expect(execute).toHaveBeenCalledTimes(2);
    expect(existsSync(join(repo, orderRunsDirOf('ord-1')))).toBe(true);
  });

  it('retries a run whose session summary never reached the memory branch', async () => {
    const repo = makeRepo(1);
    writeRun(repo, 'ord-1', 'first-pr', 21);
    writeRun(repo, 'ord-2', 'second-pr', 22);
    const execute = dreamOpening(repo, 90);
    const states: Record<number, PrOutcome> = {
      21: 'merged',
      22: 'merged',
      90: 'open',
    };

    const first = await dream(repo, states, execute, ['ord-2']);
    const second = await dream(repo, states, execute);

    expect(first.consolidatedRuns).toEqual(['ord-1']);
    expect(second.consolidatedRuns).toEqual(['ord-2']);
  });

  it('learns from escalated runs and takes a rerun of the order again', async () => {
    const repo = makeRepo(1);
    writeRun(repo, 'ord-1', 'stuck-order', undefined, {
      outcome: 'escalated',
    });
    const execute = dreamOpening(repo, 90);

    const first = await dream(repo, { 90: 'open' }, execute);
    writeRun(repo, 'ord-1', 'stuck-order', 31, {
      recordedAt: '2026-11-30T20:00:00.000Z',
    });
    const rerun = await dream(repo, { 31: 'merged', 90: 'open' }, execute);

    expect(first.consolidatedRuns).toEqual(['ord-1']);
    expect(execute.mock.calls[0]![1].body).toContain('escalated, not merged');
    expect(rerun.consolidatedRuns).toEqual(['ord-1']);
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

  it('records unrecorded decisions on request, without any run', async () => {
    const repo = makeRepo(1);
    mkdirSync(join(repo, 'decisions'), { recursive: true });
    mkdirSync(join(repo, '.genba/memory'), { recursive: true });
    writeFileSync(join(repo, 'decisions/old.md'), '---\n---\n');
    writeFileSync(
      join(repo, 'decisions/new.md'),
      '---\nsupersedes: old\n---\n',
    );
    writeFileSync(join(repo, 'decisions/done.md'), '---\n---\n');
    writeFileSync(
      join(repo, '.genba/memory/decisions.md'),
      '- done: skipped - no durable fact\n',
    );
    const execute = vi.fn<ExecuteDreamOrder>(async () => 0);

    await runDream(
      depsOf(repo, {}, []),
      { now: false, dryRun: false, json: true },
      execute,
    );
    expect(execute).not.toHaveBeenCalled();
    await runDream(
      depsOf(repo, {}, []),
      { now: true, dryRun: false, json: true },
      execute,
    );

    const { body } = execute.mock.calls[0]![1];
    expect(body).toContain(
      '- `decisions/old.md` (replaced by `decisions/new.md`)',
    );
    expect(body).toContain('- `decisions/new.md`');
    expect(body).not.toContain('decisions/done.md');
  });
});
