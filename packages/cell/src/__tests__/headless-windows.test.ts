import type { SpawnOptions } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ProcessEntry } from '@repo/host/ports/process.port';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHeadlessRunner } from '../adapters/runners/headless.ts';

const KILL_AFTER_MS = 5_000;
const SAMPLE_MS = 1_000;
const CMD = process.env.ComSpec ?? 'cmd.exe';
const CMD_SHIM = 'C:\\Users\\dev\\AppData\\npm\\claude.cmd';
const PID = 4321;
const CHILD = 5555;

type Call = { command: string; args: string[]; options: SpawnOptions };
type Signal = [number, string];

const spec = (command: string) => ({
  command,
  args: ['-p', 'hi'],
  cwd: tmpdir(),
  env: {},
  logPath: join(mkdtempSync(join(tmpdir(), 'headless-win-')), 'step.log'),
});

const fakeChild = () =>
  Object.assign(new EventEmitter(), { pid: PID, kill: () => true });

const recordingPorts = (
  initial: ProcessEntry[] = [],
  survivors: readonly number[] = [],
) => {
  const signals: Signal[] = [];
  const state: { table: ProcessEntry[] | null } = { table: initial };
  return {
    signals,
    state,
    processes: {
      processTable: async () =>
        state.table === null ? null : [...state.table],
      signalGroup: async (pid: number, signal: 'SIGTERM' | 'SIGKILL') => {
        signals.push([pid, signal]);
        if (survivors.includes(pid)) return false;
        if (state.table !== null) {
          state.table = state.table.filter((entry) => entry.pid !== pid);
        }
        return true;
      },
    },
  };
};

describe('headless runner on Windows', () => {
  beforeEach(() => {
    vi.useFakeTimers({
      toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'],
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('stops the process tree, then kills it after the grace period', async () => {
    // Arrange
    const child = fakeChild();
    const { processes, signals } = recordingPorts();
    const runner = createHeadlessRunner({
      processes,
      platform: 'win32',
      spawnChild: () => child,
    });
    const handle = await runner.start(spec('claude'));

    // Act
    const stopped = runner.abort(handle);
    const afterTerm = signals.slice();
    await vi.advanceTimersByTimeAsync(KILL_AFTER_MS);
    const afterGrace = signals.slice();
    child.emit('close', 1);
    const gone = await stopped;

    // Assert
    expect(afterTerm).toEqual([[PID, 'SIGTERM']]);
    expect(afterGrace).toEqual([
      [PID, 'SIGTERM'],
      [PID, 'SIGKILL'],
    ]);
    expect(gone).toBe(true);
  });

  it('starts a .cmd runner through cmd.exe', async () => {
    // Arrange
    const calls: Call[] = [];
    const { processes } = recordingPorts();
    const runner = createHeadlessRunner({
      processes,
      platform: 'win32',
      spawnChild: (command, args, options) => {
        calls.push({ command, args, options });
        return fakeChild();
      },
      resolve: () => CMD_SHIM,
    });

    // Act
    await runner.start(spec('claude'));

    // Assert
    const [call] = calls;
    expect(calls).toHaveLength(1);
    expect(call?.command).toBe(CMD);
    expect(call?.args.slice(0, 3)).toEqual(['/d', '/s', '/c']);
    expect(call?.options.windowsVerbatimArguments).toBe(true);
    expect(call?.options.detached).toBe(false);
  });

  it('refuses a percent sign in a .cmd runner argument without spawning', async () => {
    // Arrange
    const calls: Call[] = [];
    const { processes } = recordingPorts();
    const runner = createHeadlessRunner({
      processes,
      platform: 'win32',
      spawnChild: (command, args, options) => {
        calls.push({ command, args, options });
        return fakeChild();
      },
      resolve: () => CMD_SHIM,
    });

    // Act
    const started = runner.start({ ...spec('claude'), args: ['-p', '%PATH%'] });

    // Assert
    await expect(started).rejects.toThrow();
    expect(calls).toEqual([]);
  });

  it('kills a descendant that outlives the leader', async () => {
    // Arrange
    const table: ProcessEntry[] = [
      { pid: PID, parentPid: 1 },
      { pid: CHILD, parentPid: PID },
    ];
    const child = fakeChild();
    const { processes, signals } = recordingPorts(table);
    const runner = createHeadlessRunner({
      processes,
      platform: 'win32',
      spawnChild: () => child,
    });
    const handle = await runner.start(spec('claude'));
    await vi.advanceTimersByTimeAsync(SAMPLE_MS);

    // Act
    child.emit('close', 0);
    const gone = await runner.abort(handle);

    // Assert
    expect(signals).toEqual([[CHILD, 'SIGKILL']]);
    expect(gone).toBe(true);
  });

  it('reports an unconfirmed sweep while a descendant survives the kill, then confirms it on retry', async () => {
    // Arrange
    const table: ProcessEntry[] = [
      { pid: PID, parentPid: 1 },
      { pid: CHILD, parentPid: PID },
    ];
    const child = fakeChild();
    const { processes, signals, state } = recordingPorts(table, [CHILD]);
    const runner = createHeadlessRunner({
      processes,
      platform: 'win32',
      spawnChild: () => child,
    });
    const handle = await runner.start(spec('claude'));
    await vi.advanceTimersByTimeAsync(SAMPLE_MS);
    child.emit('close', 0);
    const firstSweep = await runner.abort(handle);

    // Act
    state.table = [];
    const retry = await runner.abort(handle);

    // Assert
    expect(firstSweep).toBe(false);
    expect(retry).toBe(true);
    expect(signals).toEqual([[CHILD, 'SIGKILL']]);
  });

  it('spares a recorded descendant whose pid now has another parent', async () => {
    // Arrange
    const child = fakeChild();
    const { processes, signals, state } = recordingPorts([
      { pid: PID, parentPid: 1 },
      { pid: CHILD, parentPid: PID },
    ]);
    const runner = createHeadlessRunner({
      processes,
      platform: 'win32',
      spawnChild: () => child,
    });
    const handle = await runner.start(spec('claude'));
    await vi.advanceTimersByTimeAsync(SAMPLE_MS);

    // Act
    state.table = [{ pid: CHILD, parentPid: 99 }];
    child.emit('close', 0);
    const gone = await runner.abort(handle);

    // Assert
    expect(signals).toEqual([]);
    expect(gone).toBe(true);
  });

  it('reports an unconfirmed stop, then confirms it on retry', async () => {
    // Arrange
    const child = fakeChild();
    const { processes } = recordingPorts();
    const runner = createHeadlessRunner({
      processes,
      platform: 'win32',
      spawnChild: () => child,
    });
    const handle = await runner.start(spec('claude'));
    const firstStop = runner.abort(handle);
    await vi.advanceTimersByTimeAsync(KILL_AFTER_MS * 2);
    const first = await firstStop;

    // Act
    const retry = runner.abort(handle);
    child.emit('close', 1);
    const second = await retry;

    // Assert
    expect(first).toBe(false);
    expect(second).toBe(true);
  });

  it('keeps the run after an unreadable process table, then sweeps on retry', async () => {
    // Arrange
    const table: ProcessEntry[] = [
      { pid: PID, parentPid: 1 },
      { pid: CHILD, parentPid: PID },
    ];
    const child = fakeChild();
    const { processes, signals, state } = recordingPorts(table);
    const runner = createHeadlessRunner({
      processes,
      platform: 'win32',
      spawnChild: () => child,
    });
    const handle = await runner.start(spec('claude'));
    await vi.advanceTimersByTimeAsync(SAMPLE_MS);
    state.table = null;
    child.emit('close', 0);
    const firstSweep = await runner.abort(handle);

    // Act
    state.table = table;
    const retry = await runner.abort(handle);

    // Assert
    expect(firstSweep).toBe(false);
    expect(retry).toBe(true);
    expect(signals).toEqual([[CHILD, 'SIGKILL']]);
  });

  it('never signals a leader that already exited', async () => {
    // Arrange
    const child = fakeChild();
    const { processes, signals } = recordingPorts();
    const runner = createHeadlessRunner({
      processes,
      platform: 'win32',
      spawnChild: () => child,
    });
    const handle = await runner.start(spec('claude'));
    child.emit('close', 0);

    // Act
    const gone = await runner.abort(handle);

    // Assert
    expect(signals).toEqual([]);
    expect(gone).toBe(true);
  });
});
