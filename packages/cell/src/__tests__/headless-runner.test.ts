import { EventEmitter } from 'node:events';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHeadlessRunner } from '../adapters/runners/headless.ts';
import type { SpawnedChild } from '../adapters/runners/headless.ts';
import type { ProcessEntry } from '@repo/host/process/spawn';

const KILL_AFTER_MS = 5_000;

const IGNORES_TERM = [
  "process.on('SIGTERM', () => {});",
  "process.stdout.write('ready');",
  'setInterval(() => {}, 1000);',
].join('\n');

const PRINTS_AND_EXITS =
  "process.stdout.write('step done'); process.stderr.write('warn');";

type FakeSpawnCall = {
  command: string;
  args: readonly string[];
  detached: boolean;
  windowsVerbatimArguments: boolean;
};

const spec = (script: string, logPath: string) => ({
  command: process.execPath,
  args: ['-e', script],
  cwd: tmpdir(),
  env: {},
  logPath,
});

const fakeChild = (
  pid: number,
): { child: SpawnedChild; emitClose: (code: number) => void } => {
  const emitter = new EventEmitter();
  const child: SpawnedChild = {
    pid,
    once: ((event: string, listener: (...args: unknown[]) => void) => {
      emitter.once(event, listener);
      return child;
    }) as SpawnedChild['once'],
    kill: () => true,
  };
  return {
    child,
    emitClose: (code: number) => {
      emitter.emit('close', code);
    },
  };
};

describe('headless runner', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it('writes stdout and stderr to the step log and reports the exit code', async () => {
    const logPath = join(
      mkdtempSync(join(tmpdir(), 'headless-')),
      '.cell',
      'build',
      'step.log',
    );
    const runner = createHeadlessRunner();

    const handle = await runner.start(spec(PRINTS_AND_EXITS, logPath));
    const outcome = await runner.wait(handle);

    expect(outcome.exitCode).toBe(0);
    expect(readFileSync(logPath, 'utf8')).toBe('step donewarn');
  });

  it.skipIf(process.platform === 'win32')(
    'sends SIGTERM on abort and SIGKILL only after five seconds, then confirms the exit',
    async () => {
      const logPath = join(
        mkdtempSync(join(tmpdir(), 'headless-')),
        'step.log',
      );
      const runner = createHeadlessRunner();
      const handle = await runner.start(spec(IGNORES_TERM, logPath));
      let finished = false;
      const outcome = runner.wait(handle).then((result) => {
        finished = true;
        return result;
      });
      await vi.waitFor(() =>
        expect(readFileSync(logPath, 'utf8')).toContain('ready'),
      );

      const stopped = runner.abort(handle);
      await vi.advanceTimersByTimeAsync(KILL_AFTER_MS - 1);
      const stillRunning = !finished;
      await vi.advanceTimersByTimeAsync(1);
      const gone = await stopped;
      const result = await outcome;

      expect(stillRunning).toBe(true);
      expect(gone).toBe(true);
      expect(result.exitCode).toBe(-1);
    },
  );

  it('keeps the forge token out of the agent process and passes the run env', async () => {
    vi.stubEnv('GH_TOKEN', 'fake-gh-token');
    const logPath = join(mkdtempSync(join(tmpdir(), 'headless-')), 'step.log');
    const printEnv = 'process.stdout.write(JSON.stringify(process.env));';
    const runner = createHeadlessRunner();

    const handle = await runner.start({
      ...spec(printEnv, logPath),
      env: { FAKE_RUN_VAR: 'set' },
    });
    await runner.wait(handle);
    const printed = JSON.parse(readFileSync(logPath, 'utf8')) as Record<
      string,
      string
    >;

    expect(printed).not.toHaveProperty('GH_TOKEN');
    expect(Object.keys(printed).map((key) => key.toUpperCase())).toContain(
      'PATH',
    );
    expect(printed['FAKE_RUN_VAR']).toBe('set');
  });

  it('stops the agent children with it when the run is aborted', async () => {
    vi.useRealTimers();
    const dir = mkdtempSync(join(tmpdir(), 'headless-'));
    const childPidFile = join(dir, 'child.pid');
    const script = [
      "const { spawn } = require('node:child_process');",
      "const { writeFileSync } = require('node:fs');",
      "const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });",
      `writeFileSync(${JSON.stringify(childPidFile)}, String(child.pid));`,
      'setInterval(() => {}, 1000);',
    ].join('\n');
    const runner = createHeadlessRunner();
    const handle = await runner.start(spec(script, join(dir, 'step.log')));
    await vi.waitFor(() => {
      expect(existsSync(childPidFile)).toBe(true);
      expect(Number(readFileSync(childPidFile, 'utf8').trim())).toBeGreaterThan(
        0,
      );
    });
    const childPid = Number(readFileSync(childPidFile, 'utf8').trim());

    const gone = await runner.abort(handle);

    expect(gone).toBe(true);
    await vi.waitFor(() => expect(() => process.kill(childPid, 0)).toThrow(), {
      timeout: 5_000,
    });
  });
});

describe('headless runner on win32', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('invokes .cmd shims via cmd.exe with verbatim args and metacharacter escaping without backslash-quotes', async () => {
    const calls: FakeSpawnCall[] = [];
    const { child, emitClose } = fakeChild(7001);
    const runner = createHeadlessRunner({
      platform: 'win32',
      which: (bin) =>
        bin === 'claude' ? 'C:\\Users\\dev\\AppData\\claude.cmd' : null,
      env: { ComSpec: 'C:\\Windows\\System32\\cmd.exe' },
      listProcesses: async () => [],
      killTree: async () => true,
      spawnProcess: (command, args, options) => {
        calls.push({
          command,
          args,
          detached: options.detached,
          windowsVerbatimArguments: options.windowsVerbatimArguments,
        });
        return child;
      },
    });
    const logPath = join(
      mkdtempSync(join(tmpdir(), 'headless-win-')),
      'step.log',
    );

    const handle = await runner.start({
      command: 'claude',
      args: ['-p', 'say "hi" & echo | %PATH% ^ end\\'],
      cwd: tmpdir(),
      env: {},
      logPath,
    });
    emitClose(0);
    await runner.wait(handle);

    expect(calls).toHaveLength(1);
    const call = calls[0]!;
    expect(call.command).toBe('C:\\Windows\\System32\\cmd.exe');
    expect(call.detached).toBe(false);
    expect(call.windowsVerbatimArguments).toBe(true);
    expect(call.args.slice(0, 3)).toEqual(['/d', '/s', '/c']);
    const cmdLine = call.args[3]!;
    expect(cmdLine).not.toContain('\\"hi\\"');
    expect(cmdLine).toContain('"C:\\Users\\dev\\AppData\\claude.cmd"');
    expect(cmdLine).toContain('say ""hi""');
    expect(cmdLine).toContain('& echo | "^%"PATH"^%" ^ end\\\\');
  });

  it('spawns non-.cmd binaries directly without verbatim cmd.exe wrapping', async () => {
    const calls: FakeSpawnCall[] = [];
    const { child, emitClose } = fakeChild(7002);
    const runner = createHeadlessRunner({
      platform: 'win32',
      which: () => 'C:\\Program Files\\nodejs\\node.exe',
      listProcesses: async () => [],
      killTree: async () => true,
      spawnProcess: (command, args, options) => {
        calls.push({
          command,
          args,
          detached: options.detached,
          windowsVerbatimArguments: options.windowsVerbatimArguments,
        });
        return child;
      },
    });
    const logPath = join(
      mkdtempSync(join(tmpdir(), 'headless-win-')),
      'step.log',
    );

    const handle = await runner.start({
      command: 'node',
      args: ['-e', 'process.exit(0)'],
      cwd: tmpdir(),
      env: {},
      logPath,
    });
    emitClose(0);
    await runner.wait(handle);

    expect(calls[0]).toEqual({
      command: 'C:\\Program Files\\nodejs\\node.exe',
      args: ['-e', 'process.exit(0)'],
      detached: false,
      windowsVerbatimArguments: false,
    });
  });

  it('uses graceful then forced tree-kill on abort when process ignores first signal', async () => {
    const kills: Array<{ pid: number; force: boolean }> = [];
    const { child, emitClose } = fakeChild(7003);
    const runner = createHeadlessRunner({
      platform: 'win32',
      which: () => 'C:\\bin\\agent.exe',
      listProcesses: async () => [],
      killTree: async (pid, force) => {
        kills.push({ pid, force });
        if (force) emitClose(-1);
        return true;
      },
      spawnProcess: () => child,
    });
    const logPath = join(
      mkdtempSync(join(tmpdir(), 'headless-win-')),
      'step.log',
    );
    const handle = await runner.start({
      command: 'agent',
      args: [],
      cwd: tmpdir(),
      env: {},
      logPath,
    });

    const stopping = runner.abort(handle);
    await vi.advanceTimersByTimeAsync(KILL_AFTER_MS - 1);
    expect(kills).toEqual([{ pid: 7003, force: false }]);
    await vi.advanceTimersByTimeAsync(1);
    const stopped = await stopping;

    expect(stopped).toBe(true);
    expect(kills).toEqual([
      { pid: 7003, force: false },
      { pid: 7003, force: true },
    ]);
  });

  it('sweeps recorded descendants after leader exit and retries if a child remains', async () => {
    let table: ProcessEntry[] = [
      { pid: 7004, parentPid: 1 },
      { pid: 8001, parentPid: 7004 },
      { pid: 8002, parentPid: 8001 },
    ];
    let killAttempts = 0;
    const { child, emitClose } = fakeChild(7004);
    const runner = createHeadlessRunner({
      platform: 'win32',
      which: () => 'C:\\bin\\agent.exe',
      listProcesses: async () => table,
      killTree: async (pid) => {
        killAttempts += 1;
        if (killAttempts === 1) return false;
        if (pid === 8002) {
          table = table.filter((entry) => entry.pid !== 8002);
        }
        return true;
      },
      spawnProcess: () => child,
    });
    const logPath = join(
      mkdtempSync(join(tmpdir(), 'headless-win-')),
      'step.log',
    );
    const handle = await runner.start({
      command: 'agent',
      args: [],
      cwd: tmpdir(),
      env: {},
      logPath,
    });
    emitClose(0);
    await runner.wait(handle);

    const firstAttempt = await runner.abort(handle);
    // Simulate 8001 PID reused under a different parent, while 8002 was killed.
    table = [{ pid: 8001, parentPid: 9999 }];
    const secondAttempt = await runner.abort(handle);

    expect(firstAttempt).toBe(false);
    expect(secondAttempt).toBe(true);
  });
});
