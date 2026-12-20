import { existsSync, mkdtempSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createProcessAdapter } from '@repo/host/process/spawn';
import type { ProcessPort } from '@repo/host/ports/process.port';
import {
  createHerdrCoreRunner,
  type HerdrCoreFactEvent,
} from '../herdr-core.ts';
import { runPaneSpec } from '../pane-exec.ts';
import { createRoutingRunner } from '../routing.ts';
import type { RunnerPort } from '../runner.port.ts';

const PRINT_ENV_AND_CHECK_SPEC = [
  'const fs = require("node:fs");',
  'const out = { env: process.env, specExists: fs.existsSync(process.argv[1]) };',
  'fs.writeFileSync(process.argv[2], JSON.stringify(out));',
].join(' ');

type StreamController = {
  push: (line: string) => void;
  close: () => void;
  fail: (error: Error) => void;
  openEvents: (
    args: readonly string[],
    signal: AbortSignal,
  ) => AsyncIterable<string>;
};

const createFakeStream = (): StreamController => {
  const queue: Array<
    | { type: 'line'; value: string }
    | { type: 'end' }
    | { type: 'error'; error: Error }
  > = [];
  let notify: (() => void) | undefined;

  const wake = (): void => {
    const fn = notify;
    notify = undefined;
    fn?.();
  };

  return {
    push: (value) => {
      queue.push({ type: 'line', value });
      wake();
    },
    close: () => {
      queue.push({ type: 'end' });
      wake();
    },
    fail: (error) => {
      queue.push({ type: 'error', error });
      wake();
    },
    openEvents: (_args, signal) => ({
      async *[Symbol.asyncIterator]() {
        const onAbort = (): void => wake();
        signal.addEventListener('abort', onAbort, { once: true });
        try {
          for (;;) {
            if (signal.aborted) break;
            const item = queue.shift();
            if (item === undefined) {
              await new Promise<void>((resolve) => {
                notify = resolve;
              });
              continue;
            }
            if (item.type === 'end') break;
            if (item.type === 'error') throw item.error;
            yield item.value;
          }
        } finally {
          signal.removeEventListener('abort', onAbort);
        }
      },
    }),
  };
};

const fakeEvent = (
  type: string,
  terminal: string,
  seq: number,
  data: Record<string, unknown> = {},
): string =>
  JSON.stringify({
    jsonrpc: '2.0',
    method: 'event',
    params: { type, terminal, seq, data },
  });

const closedEvents = async function* (): AsyncIterable<string> {
  // Ends immediately so tests running fake pane specs resolve via exitFile fallback.
};

const fakeHc = (
  calls: string[][],
  onRun: (specPath: string, args: string[]) => void,
  options?: {
    onRead?: () => Promise<{
      exitCode: number;
      stdout: string;
      stderr: string;
    }>;
    onRm?: () => Promise<{
      exitCode: number;
      stdout: string;
      stderr: string;
    }>;
    onKill?: () => Promise<{
      exitCode: number;
      stdout: string;
      stderr: string;
    }>;
    onGet?: (address: string) => Promise<{
      exitCode: number;
      stdout: string;
      stderr: string;
    }>;
    onLs?: () => Promise<{
      exitCode: number;
      stdout: string;
      stderr: string;
    }>;
    runOutput?: string;
    runExitCode?: number;
  },
): ProcessPort => ({
  ...createProcessAdapter(),
  isAlive: () => true,
  isGroupAlive: () => false,
  signalGroup: () => undefined,
  run: async (_command, args) => {
    calls.push([...args]);
    if (args[0] === 'run') {
      if ((options?.runExitCode ?? 0) !== 0) {
        return {
          exitCode: options!.runExitCode!,
          stdout: '',
          stderr: 'hc failed',
        };
      }
      const sep = args.indexOf('--');
      const specPath = args[args.length - 1]!;
      onRun(specPath, args.slice(0, sep));
      return {
        exitCode: 0,
        stdout:
          options?.runOutput ??
          JSON.stringify({ address: 't7', state: 'live' }),
        stderr: '',
      };
    }
    if (args[0] === 'read' && options?.onRead !== undefined) {
      return options.onRead();
    }
    if (args[0] === 'kill' && options?.onKill !== undefined) {
      return options.onKill();
    }
    if (args[0] === 'rm' && options?.onRm !== undefined) {
      return options.onRm();
    }
    if (args[0] === 'get' && options?.onGet !== undefined) {
      return options.onGet(args[args.length - 1]!);
    }
    if (args[0] === 'ls' && options?.onLs !== undefined) {
      return options.onLs();
    }
    return { exitCode: 0, stdout: '', stderr: '' };
  },
});

describe('herdr-core runner', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('launches hc run --bg --json with sanitized name, non-secret labels, and 0o600 spec', async () => {
    vi.stubEnv('GENBA_CELL_TOKEN', 'super-secret-token');
    vi.stubEnv('GENBA_DAEMON_URL', 'http://127.0.0.1:9999');
    vi.stubEnv('GITHUB_TOKEN', 'fake-github-token');
    const dir = mkdtempSync(join(tmpdir(), 'herdr-core-'));
    const outFile = join(dir, 'out.json');
    const calls: string[][] = [];
    let runArgs: string[] = [];
    const runner = createHerdrCoreRunner({
      process: fakeHc(calls, (specPath, flags) => {
        runArgs = flags;
        if (process.platform !== 'win32') {
          expect(statSync(specPath).mode & 0o777).toBe(0o600);
        }
        void runPaneSpec(specPath);
      }),
      repoRoot: dir,
      execCommand: ['/usr/local/bin/genba', '__exec'],
      openEvents: closedEvents,
    });

    const handle = await runner.start({
      command: process.execPath,
      args: [
        '-e',
        PRINT_ENV_AND_CHECK_SPEC,
        join(dir, 'build', `hc-1-${process.pid}.json`),
        outFile,
      ],
      cwd: dir,
      env: { FAKE_RUN_VAR: 'set' },
      logPath: join(dir, 'build', 'step.log'),
      pane: {
        workspace: 'my repo / cell 1',
        tab: 'Build:Add_Very-Long-Order-Slug-Name-Here!!!',
        logsCommand: 'genba logs',
        mode: 'core',
      },
    });
    const outcome = await runner.wait(handle);
    await runner.abort(handle);

    const recorded = JSON.parse(readFileSync(outFile, 'utf8')) as {
      env: Record<string, string>;
      specExists: boolean;
    };
    const nameIndex = runArgs.indexOf('--name');
    const terminalName = runArgs[nameIndex + 1]!;
    const joinedFlags = runArgs.join(' ');

    expect(runArgs).toEqual(
      expect.arrayContaining(['run', '--bg', '--json', '--cwd', dir]),
    );
    expect(terminalName).toMatch(/^[a-z0-9_-]{1,32}$/);
    expect(joinedFlags).not.toContain('super-secret-token');
    expect(joinedFlags).not.toContain('127.0.0.1:9999');
    expect(joinedFlags).not.toContain('GENBA_CELL_TOKEN');
    expect(joinedFlags).not.toContain('GENBA_DAEMON_URL');
    expect(outcome.exitCode).toBe(0);
    expect(recorded.specExists).toBe(false);
    expect(recorded.env).not.toHaveProperty('GITHUB_TOKEN');
    expect(recorded.env['FAKE_RUN_VAR']).toBe('set');
    expect(existsSync(handle.marker!)).toBe(false);
  });

  it('captures terminal output via hc read --lines 500 on wait', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'herdr-core-read-'));
    const calls: string[][] = [];
    const runner = createHerdrCoreRunner({
      process: fakeHc(
        calls,
        (specPath) => {
          void runPaneSpec(specPath);
        },
        {
          onRead: async () => ({
            exitCode: 0,
            stdout: 'terminal transcript line\n',
            stderr: '',
          }),
        },
      ),
      repoRoot: dir,
      execCommand: ['genba', '__exec'],
      openEvents: closedEvents,
    });
    const logPath = join(dir, 'build', 'step.log');

    const handle = await runner.start({
      command: process.execPath,
      args: ['-e', 'process.exit(0)'],
      cwd: dir,
      env: {},
      logPath,
      pane: {
        workspace: 'ws',
        tab: 'build',
        logsCommand: 'logs',
        mode: 'core',
      },
    });
    const outcome = await runner.wait(handle);
    await runner.abort(handle);

    expect(outcome).toEqual({ exitCode: 0 });
    expect(readFileSync(logPath, 'utf8')).toBe('terminal transcript line\n');
    expect(calls).toContainEqual(['read', '--lines', '500', 't7']);
  });

  it('kills terminal, stops process group, and captures screen on abort', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'herdr-core-abort-'));
    const events: string[] = [];
    let alive = true;
    const base = fakeHc(
      [],
      (specPath) => {
        void runPaneSpec(specPath);
      },
      {
        onKill: async () => {
          events.push('hc:kill:t7');
          return { exitCode: 0, stdout: '', stderr: '' };
        },
        onRead: async () => {
          events.push('hc:read:t7');
          return { exitCode: 0, stdout: 'stopped output\n', stderr: '' };
        },
      },
    );
    const runner = createHerdrCoreRunner({
      process: {
        ...base,
        isGroupAlive: () => alive,
        signalGroup: (_pid, signal) => {
          events.push(`signal:${signal}`);
          alive = false;
        },
      },
      repoRoot: dir,
      execCommand: ['genba', '__exec'],
      openEvents: closedEvents,
    });
    const logPath = join(dir, 'build', 'step.log');

    const handle = await runner.start({
      command: process.execPath,
      args: ['-e', 'setTimeout(() => process.exit(0), 200)'],
      cwd: dir,
      env: {},
      logPath,
      pane: {
        workspace: 'ws',
        tab: 'build',
        logsCommand: 'logs',
        mode: 'core',
      },
    });
    const stopped = await runner.abort(handle);

    expect(stopped).toBe(true);
    expect(events).toEqual(['hc:kill:t7', 'signal:SIGTERM', 'hc:read:t7']);
    expect(readFileSync(logPath, 'utf8')).toBe('stopped output\n');
  });

  it('removes finished terminal once on closeFinished and ignores rm errors', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'herdr-core-rm-'));
    let rmCalls = 0;
    const runner = createHerdrCoreRunner({
      process: fakeHc(
        [],
        (specPath) => {
          void runPaneSpec(specPath);
        },
        {
          onRm: async () => {
            rmCalls += 1;
            throw new Error('hc unreachable');
          },
        },
      ),
      repoRoot: dir,
      execCommand: ['genba', '__exec'],
      openEvents: closedEvents,
    });

    const handle = await runner.start({
      command: process.execPath,
      args: ['-e', 'process.exit(0)'],
      cwd: dir,
      env: {},
      logPath: join(dir, 'deliver', 'step.log'),
      pane: {
        workspace: 'ws',
        tab: 'deliver',
        logsCommand: 'logs',
        mode: 'core',
      },
    });
    await runner.wait(handle);
    await runner.abort(handle);

    await expect(runner.closeFinished?.()).resolves.toBeUndefined();
    await expect(runner.closeFinished?.()).resolves.toBeUndefined();
    expect(rmCalls).toBe(1);
  });

  it('cleans up terminal and temp files when pid never appears', async () => {
    vi.useFakeTimers();
    const dir = mkdtempSync(join(tmpdir(), 'herdr-core-fail-'));
    const calls: string[][] = [];
    const runner = createHerdrCoreRunner({
      process: fakeHc(calls, () => {
        // Never invoke runPaneSpec so pidFile is never written.
      }),
      repoRoot: dir,
      execCommand: ['genba', '__exec'],
      openEvents: closedEvents,
    });

    const startPromise = runner.start({
      command: process.execPath,
      args: [],
      cwd: dir,
      env: {},
      logPath: join(dir, 'build', 'step.log'),
      pane: {
        workspace: 'ws',
        tab: 'build',
        logsCommand: 'logs',
        mode: 'core',
      },
    });
    const rejection = expect(startPromise).rejects.toThrow(
      'the hc terminal did not start the agent',
    );
    await vi.advanceTimersByTimeAsync(11_000);
    await rejection;
    vi.useRealTimers();

    expect(calls).toContainEqual(['kill', 't7']);
    expect(calls).toContainEqual(['rm', 't7']);
    expect(existsSync(join(dir, 'build', `hc-1-${process.pid}.json`))).toBe(
      false,
    );
  });

  it('routes headless, old pane, and core pane runs in createRoutingRunner', async () => {
    const started: string[] = [];
    const make = (label: string): RunnerPort => ({
      start: async () => {
        started.push(label);
        return { id: `${label}-1` };
      },
      abort: async () => true,
      wait: async () => ({ exitCode: 0 }),
    });
    const routed = createRoutingRunner(
      make('headless'),
      make('old'),
      make('core'),
    );
    const base = {
      command: 'echo',
      args: [],
      cwd: '/tmp',
      env: {},
      logPath: '/tmp/step.log',
    };

    await routed.start(base);
    await routed.start({
      ...base,
      pane: { workspace: 'ws', tab: 'a', logsCommand: 'logs', mode: 'old' },
    });
    await routed.start({
      ...base,
      pane: { workspace: 'ws', tab: 'b', logsCommand: 'logs', mode: 'core' },
    });

    expect(started).toEqual(['headless', 'old', 'core']);
  });

  it('resolves wait from finished event without polling hc get', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'herdr-core-event-wait-'));
    const calls: string[][] = [];
    const stream = createFakeStream();
    const events: HerdrCoreFactEvent[] = [];
    const abortController = new AbortController();
    const runner = createHerdrCoreRunner({
      process: fakeHc(calls, (specPath) => {
        const pidFile = `${specPath}.pid`;
        void import('node:fs').then(({ writeFileSync }) => {
          writeFileSync(pidFile, String(process.pid));
        });
      }),
      repoRoot: dir,
      execCommand: ['genba', '__exec'],
      signal: abortController.signal,
      onEvent: (event) => events.push(event),
      openEvents: stream.openEvents,
    });

    const handle = await runner.start({
      command: process.execPath,
      args: ['-e', 'setTimeout(() => {}, 5000)'],
      cwd: dir,
      env: {},
      logPath: join(dir, 'build', 'step.log'),
      pane: {
        workspace: 'ws',
        tab: 'build',
        logsCommand: 'logs',
        mode: 'core',
      },
    });
    const waitPromise = runner.wait(handle);
    const startMs = Date.now();
    stream.push(
      fakeEvent('finished', 't7', 10, { exit_code: 0, reason: 'exited' }),
    );
    const outcome = await waitPromise;
    const elapsedMs = Date.now() - startMs;
    abortController.abort();

    expect(outcome).toEqual({ exitCode: 0 });
    expect(elapsedMs).toBeLessThan(150);
    expect(calls.some((call) => call[0] === 'get')).toBe(false);
    expect(events).toHaveLength(1);
    expect(events[0]?.type).toBe('[FACT]_HERDR_FINISHED');
    expect(events[0]?.payload).toEqual({
      address: 't7',
      exitCode: 0,
      reason: 'exited',
      seq: 10,
    });
  });

  it('emits normalized UTC fact events without leaking secret, env, or prompt fields', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'herdr-core-event-norm-'));
    const stream = createFakeStream();
    const events: HerdrCoreFactEvent[] = [];
    const abortController = new AbortController();
    const runner = createHerdrCoreRunner({
      process: fakeHc([], (specPath) => {
        const pidFile = `${specPath}.pid`;
        void import('node:fs').then(({ writeFileSync }) => {
          writeFileSync(pidFile, String(process.pid));
        });
      }),
      repoRoot: dir,
      execCommand: ['genba', '__exec'],
      signal: abortController.signal,
      onEvent: (event) => events.push(event),
      openEvents: stream.openEvents,
    });

    await runner.start({
      command: process.execPath,
      args: [],
      cwd: dir,
      env: {},
      logPath: join(dir, 'build', 'step.log'),
      pane: {
        workspace: 'ws',
        tab: 'build',
        logsCommand: 'logs',
        mode: 'core',
      },
    });
    stream.push(
      fakeEvent('status', 't7', 1, {
        name: 'build',
        state: 'live',
        status: 'working',
        env: { SECRET_KEY: 'top-secret' },
        argv: ['claude', 'raw prompt text'],
        prompt: 'do not leak',
      }),
    );
    stream.push(fakeEvent('turn', 't7', 2, { turn: 3 }));
    stream.push(fakeEvent('lost', 't7', 3, { reason: 'server_restart' }));
    stream.push(fakeEvent('restarted', 't7', 4, { state: 'live' }));
    await new Promise((resolve) => setTimeout(resolve, 25));
    abortController.abort();

    expect(events.map((e) => e.type)).toEqual([
      '[FACT]_HERDR_STATUS',
      '[FACT]_HERDR_TURN',
      '[FACT]_HERDR_LOST',
      '[FACT]_HERDR_RESTARTED',
    ]);
    for (const event of events) {
      expect(event.id.length).toBeGreaterThan(0);
      expect(event.occurredAt).toMatch(/^\d{4}-\d{2}-\d{2}T.*Z$/);
      const serialized = JSON.stringify(event);
      expect(serialized).not.toContain('top-secret');
      expect(serialized).not.toContain('raw prompt text');
      expect(serialized).not.toContain('do not leak');
      expect(serialized).not.toContain('"env"');
      expect(serialized).not.toContain('"argv"');
    }
    expect(events[0]?.payload).toEqual({
      address: 't7',
      name: 'build',
      state: 'live',
      status: 'working',
      seq: 1,
    });
    expect(events[1]?.payload).toEqual({ address: 't7', turn: 3, seq: 2 });
    expect(events[2]?.payload).toEqual({
      address: 't7',
      reason: 'server_restart',
      seq: 3,
    });
    expect(events[3]?.payload).toEqual({
      address: 't7',
      state: 'live',
      seq: 4,
    });
  });

  it('recovers from missed event via hc ls snapshot and ignores stale seq', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'herdr-core-missed-'));
    const calls: string[][] = [];
    const stream = createFakeStream();
    const events: HerdrCoreFactEvent[] = [];
    const abortController = new AbortController();
    const runner = createHerdrCoreRunner({
      process: fakeHc(
        calls,
        (specPath) => {
          const pidFile = `${specPath}.pid`;
          void import('node:fs').then(({ writeFileSync }) => {
            writeFileSync(pidFile, String(process.pid));
          });
        },
        {
          onLs: async () => ({
            exitCode: 0,
            stdout: JSON.stringify({
              seq: 20,
              terminals: [
                {
                  address: 't7',
                  state: 'finished',
                  exit_code: 42,
                  reason: 'exited',
                },
              ],
            }),
            stderr: '',
          }),
        },
      ),
      repoRoot: dir,
      execCommand: ['genba', '__exec'],
      signal: abortController.signal,
      onEvent: (event) => events.push(event),
      openEvents: stream.openEvents,
    });

    const handle = await runner.start({
      command: process.execPath,
      args: [],
      cwd: dir,
      env: {},
      logPath: join(dir, 'build', 'step.log'),
      pane: {
        workspace: 'ws',
        tab: 'build',
        logsCommand: 'logs',
        mode: 'core',
      },
    });
    const waitPromise = runner.wait(handle);
    stream.push(JSON.stringify({ jsonrpc: '2.0', method: 'missed' }));
    stream.push(fakeEvent('status', 't7', 19, { status: 'stale' }));
    stream.push(fakeEvent('status', 't7', 21, { status: 'fresh' }));
    const outcome = await waitPromise;
    await new Promise((resolve) => setTimeout(resolve, 25));
    abortController.abort();

    expect(outcome).toEqual({ exitCode: 42 });
    expect(calls).toContainEqual(['ls', '--json', '--label', 'genba=true']);
    expect(events.some((e) => e.payload.status === 'stale')).toBe(false);
    expect(events.some((e) => e.payload.status === 'fresh')).toBe(true);
    expect(events.some((e) => e.type === '[FACT]_HERDR_FINISHED')).toBe(true);
  });

  it('reconnects after stream drop and resolves wait via bounded hc get fallback', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'herdr-core-reconnect-'));
    const calls: string[][] = [];
    const abortController = new AbortController();
    let connections = 0;
    let getCalls = 0;
    const runner = createHerdrCoreRunner({
      process: fakeHc(
        calls,
        (specPath) => {
          const pidFile = `${specPath}.pid`;
          void import('node:fs').then(({ writeFileSync }) => {
            writeFileSync(pidFile, String(process.pid));
          });
        },
        {
          onGet: async (address) => {
            getCalls += 1;
            return {
              exitCode: 0,
              stdout: JSON.stringify({
                address,
                state: 'finished',
                exit_code: 7,
              }),
              stderr: '',
            };
          },
        },
      ),
      repoRoot: dir,
      execCommand: ['genba', '__exec'],
      signal: abortController.signal,
      openEvents: (_args, signal) => ({
        [Symbol.asyncIterator]: () => ({
          next: () => {
            connections += 1;
            if (connections === 1) {
              return Promise.reject(new Error('stream dropped'));
            }
            return new Promise<IteratorResult<string>>((resolve) => {
              signal.addEventListener(
                'abort',
                () => resolve({ value: undefined, done: true }),
                { once: true },
              );
            });
          },
        }),
      }),
    });

    const handle = await runner.start({
      command: process.execPath,
      args: [],
      cwd: dir,
      env: {},
      logPath: join(dir, 'build', 'step.log'),
      pane: {
        workspace: 'ws',
        tab: 'build',
        logsCommand: 'logs',
        mode: 'core',
      },
    });
    const outcome = await runner.wait(handle);
    await new Promise((resolve) => setTimeout(resolve, 260));
    abortController.abort();

    expect(outcome).toEqual({ exitCode: 7 });
    expect(getCalls).toBeGreaterThanOrEqual(1);
    expect(connections).toBeGreaterThanOrEqual(2);
  });

  it('ignores malformed lines and heartbeats without crashing', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'herdr-core-malformed-'));
    const stream = createFakeStream();
    const events: HerdrCoreFactEvent[] = [];
    const abortController = new AbortController();
    const runner = createHerdrCoreRunner({
      process: fakeHc([], (specPath) => {
        const pidFile = `${specPath}.pid`;
        void import('node:fs').then(({ writeFileSync }) => {
          writeFileSync(pidFile, String(process.pid));
        });
      }),
      repoRoot: dir,
      execCommand: ['genba', '__exec'],
      signal: abortController.signal,
      onEvent: (event) => events.push(event),
      openEvents: stream.openEvents,
    });

    const handle = await runner.start({
      command: process.execPath,
      args: [],
      cwd: dir,
      env: {},
      logPath: join(dir, 'build', 'step.log'),
      pane: {
        workspace: 'ws',
        tab: 'build',
        logsCommand: 'logs',
        mode: 'core',
      },
    });
    const waitPromise = runner.wait(handle);
    stream.push('not json at all');
    stream.push('{broken');
    stream.push(JSON.stringify({ jsonrpc: '2.0', method: 'heartbeat' }));
    stream.push(fakeEvent('finished', 't7', 5, { exit_code: 0 }));
    const outcome = await waitPromise;
    abortController.abort();

    expect(outcome).toEqual({ exitCode: 0 });
    expect(events).toHaveLength(1);
    expect(events[0]?.type).toBe('[FACT]_HERDR_FINISHED');
  });

  it('falls back without crashing when default hc events spawn fails', async () => {
    const emptyBin = mkdtempSync(join(tmpdir(), 'herdr-core-empty-bin-'));
    vi.stubEnv('PATH', emptyBin);
    const dir = mkdtempSync(join(tmpdir(), 'herdr-core-spawn-err-'));
    const abortController = new AbortController();
    let getCalls = 0;
    const runner = createHerdrCoreRunner({
      process: fakeHc(
        [],
        (specPath) => {
          const pidFile = `${specPath}.pid`;
          void import('node:fs').then(({ writeFileSync }) => {
            writeFileSync(pidFile, String(process.pid));
          });
        },
        {
          onGet: async (address) => {
            getCalls += 1;
            return {
              exitCode: 0,
              stdout: JSON.stringify({
                address,
                state: 'finished',
                exit_code: 0,
              }),
              stderr: '',
            };
          },
        },
      ),
      repoRoot: dir,
      execCommand: ['genba', '__exec'],
      signal: abortController.signal,
    });

    const handle = await runner.start({
      command: process.execPath,
      args: [],
      cwd: dir,
      env: {},
      logPath: join(dir, 'build', 'step.log'),
      pane: {
        workspace: 'ws',
        tab: 'build',
        logsCommand: 'logs',
        mode: 'core',
      },
    });
    const outcome = await runner.wait(handle);
    abortController.abort();

    expect(outcome).toEqual({ exitCode: 0 });
    expect(getCalls).toBeGreaterThanOrEqual(1);
  });
});
