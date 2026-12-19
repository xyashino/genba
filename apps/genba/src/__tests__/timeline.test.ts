import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createNodeFs } from '@repo/host/fs/node-fs';
import { createProcessAdapter } from '@repo/host/process/spawn';
import { crashPathOf, timelinePathOf } from '@repo/line/cells';
import { renderEntry, timelineLineOf } from '@repo/line/timeline';
import type { CliDeps } from '../cli/context.ts';
import { runCli } from '../cli/main.ts';
import { timelineReader } from '../cli/services/timeline-reader.ts';
import { EXIT } from '../domain/exit-codes.ts';
import { tempDir } from '@repo/cell/__tests__/support/stub-bin';

const CLEAR_SCREEN = '\x1b[2J\x1b[3J\x1b[H';

const makeWatchDeps = (
  root: string,
  isTTY: boolean,
  out: string[],
): CliDeps => ({
  cwd: root,
  port: 7072,
  selfCommand: [],
  buildCommit: null,
  sourceDir: null,
  binaryPath: 'genba',
  fs: createNodeFs(),
  readTextIfPresent: () => undefined,
  git: {} as CliDeps['git'],
  process: {
    ...createProcessAdapter(),
    run: async () => ({ exitCode: 0, stdout: `${root}/.git\n`, stderr: '' }),
  },
  catalog: {} as CliDeps['catalog'],
  forgeOf: () => {
    throw new Error('unused');
  },
  out: (text) => out.push(text),
  err: () => undefined,
  isTTY,
  onSignal: (_signal, handler) => {
    handler();
    return () => undefined;
  },
});

const entry = (second: number, cell: string, order: string) => ({
  at: `2026-01-01T12:00:0${second}.000Z`,
  cell,
  order,
  action: `step-${second}`,
});

const write = (root: string, path: string, text: string): void => {
  mkdirSync(join(root, path, '..'), { recursive: true });
  appendFileSync(join(root, path), text);
};

const actions = async (read: ReturnType<typeof timelineReader>) =>
  (await read()).map((item) => item.action);

describe('full watch', () => {
  it('replays history oldest first, crash log included, then only new entries', async () => {
    const root = tempDir('timeline');
    write(root, crashPathOf('cell-1'), timelineLineOf(entry(1, 'cell-1', 'a')));
    write(
      root,
      timelinePathOf('cell-2'),
      timelineLineOf(entry(2, 'cell-2', 'a')),
    );
    write(
      root,
      timelinePathOf('cell-1'),
      timelineLineOf(entry(3, 'cell-1', 'b')),
    );
    const read = timelineReader(createNodeFs(), root, {});

    expect(await actions(read)).toEqual(['step-1', 'step-2', 'step-3']);
    expect(await actions(read)).toEqual([]);

    const next = timelineLineOf(entry(4, 'cell-2', 'a'));
    write(root, timelinePathOf('cell-2'), next.slice(0, 20));
    expect(await actions(read)).toEqual([]);
    write(root, timelinePathOf('cell-2'), next.slice(20));
    expect(await actions(read)).toEqual(['step-4']);
  });

  it('filters by cell and by order', async () => {
    const root = tempDir('timeline-filter');
    write(
      root,
      timelinePathOf('cell-1'),
      timelineLineOf(entry(1, 'cell-1', 'a')),
    );
    write(
      root,
      timelinePathOf('cell-2'),
      timelineLineOf(entry(2, 'cell-2', 'b')),
    );
    const fs = createNodeFs();

    expect(await actions(timelineReader(fs, root, { cell: 'cell-2' }))).toEqual(
      ['step-2'],
    );
    expect(await actions(timelineReader(fs, root, { order: 'a' }))).toEqual([
      'step-1',
    ]);
  });

  it('keeps command output from driving the terminal', () => {
    const line = renderEntry(
      {
        ...entry(1, 'cell-1', 'a'),
        detail: '\u001b[2Jwiped\u0007\r\u001b]0;x',
      },
      false,
    );

    expect(line).toContain('wiped');
    expect(line).not.toMatch(/\p{Cc}/u);
  });

  it('shows nothing when no Cell has a log', async () => {
    const root = tempDir('timeline-empty');
    writeFileSync(join(root, 'unrelated'), '');

    expect(await actions(timelineReader(createNodeFs(), root, {}))).toEqual([]);
  });

  it('clears screen before header only when --clear and TTY are both true', async () => {
    const root = tempDir('timeline-clear');
    const ttyCleared: string[] = [];
    const ttyDefault: string[] = [];
    const nonTtyCleared: string[] = [];

    expect(
      await runCli(
        ['watch', '--full', '--clear'],
        makeWatchDeps(root, true, ttyCleared),
      ),
    ).toBe(EXIT.ok);
    expect(
      await runCli(['watch', '--full'], makeWatchDeps(root, true, ttyDefault)),
    ).toBe(EXIT.ok);
    expect(
      await runCli(
        ['watch', '--full', '--clear'],
        makeWatchDeps(root, false, nonTtyCleared),
      ),
    ).toBe(EXIT.ok);

    expect(ttyCleared[0]).toBe(CLEAR_SCREEN);
    expect(ttyCleared.length).toBeGreaterThanOrEqual(2);
    expect(ttyDefault[0]).not.toBe(CLEAR_SCREEN);
    expect(ttyDefault.join('\n')).not.toContain(CLEAR_SCREEN);
    expect(nonTtyCleared[0]).not.toBe(CLEAR_SCREEN);
    expect(nonTtyCleared.join('\n')).not.toContain(CLEAR_SCREEN);
  });
});
