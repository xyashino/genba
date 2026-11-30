import type { SpawnOptions } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHeadlessRunner } from '../adapters/runners/headless.ts';

const KILL_AFTER_MS = 5_000;
const CMD = process.env.ComSpec ?? 'cmd.exe';
const CMD_SHIM = 'C:\\Users\\dev\\AppData\\npm\\claude.cmd';
const PID = 4321;

type Call = { command: string; args: string[]; options: SpawnOptions };

const spec = (command: string) => ({
  command,
  args: ['-p', 'hi'],
  cwd: tmpdir(),
  env: {},
  logPath: join(mkdtempSync(join(tmpdir(), 'headless-win-')), 'step.log'),
});

const fakeChild = () =>
  Object.assign(new EventEmitter(), { pid: PID, kill: () => true });

describe('headless runner on Windows', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('stops the process tree, then kills it after the grace period', async () => {
    // Arrange
    const child = fakeChild();
    const signals: Array<[number, string]> = [];
    const runner = createHeadlessRunner({
      processes: {
        signalGroup: (pid, signal) => {
          signals.push([pid, signal]);
        },
      },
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
    const runner = createHeadlessRunner({
      processes: { signalGroup: () => undefined },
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

  it('reports an unconfirmed stop, then confirms it on retry', async () => {
    // Arrange
    const child = fakeChild();
    const runner = createHeadlessRunner({
      processes: { signalGroup: () => undefined },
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

  it('never signals a leader that already exited', async () => {
    // Arrange
    const child = fakeChild();
    const signals: Array<[number, string]> = [];
    const runner = createHeadlessRunner({
      processes: {
        signalGroup: (pid, signal) => {
          signals.push([pid, signal]);
        },
      },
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
