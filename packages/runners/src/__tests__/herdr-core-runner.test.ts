import {
  existsSync,
  mkdtempSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createProcessAdapter } from '@repo/host/process/spawn';
import type { ProcessPort } from '@repo/host/ports/process.port';
import { createHerdrCoreRunner } from '../herdr-core.ts';
import type {
  HerdrCoreEventStream,
  HerdrCoreFactEvent,
} from '../herdr-core.ts';
import { runPaneSpec } from '../pane-exec.ts';
import { createRoutingRunner } from '../routing.ts';
import type { AgentStatusEvent, RunnerPort } from '../runner.port.ts';

const PRINT_ENV_AND_CHECK_SPEC = [
  'const fs = require("node:fs");',
  'const out = { env: process.env, specExists: fs.existsSync(process.argv[1]) };',
  'fs.writeFileSync(process.argv[2], JSON.stringify(out));',
].join(' ');

type FakeStreamController = {
  stream: HerdrCoreEventStream;
  emitLine: (line: string) => void;
  emitEvent: (
    type: string,
    terminal: string,
    seq: number,
    data?: Record<string, unknown>,
  ) => void;
  drop: () => void;
  closed: () => boolean;
};

const createFakeEventStream = (): FakeStreamController => {
  const lineListeners = new Set<(line: string) => void>();
  const closeListeners = new Set<() => void>();
  let isClosed = false;

  return {
    stream: {
      onLine: (listener) => {
        lineListeners.add(listener);
      },
      onClose: (listener) => {
        closeListeners.add(listener);
      },
      close: () => {
        isClosed = true;
      },
    },
    emitLine: (line) => {
      for (const listener of lineListeners) listener(line);
    },
    emitEvent: (type, terminal, seq, data = {}) => {
      const line = JSON.stringify({
        jsonrpc: '2.0',
        method: 'event',
        params: { type, terminal, seq, data },
      });
      for (const listener of lineListeners) listener(line);
    },
    drop: () => {
      isClosed = true;
      for (const listener of closeListeners) listener();
    },
    closed: () => isClosed,
  };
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
    onSend?: (args: readonly string[]) => Promise<{
      exitCode: number;
      stdout: string;
      stderr: string;
    }>;
    onInterrupt?: (args: readonly string[]) => Promise<{
      exitCode: number;
      stdout: string;
      stderr: string;
    }>;
    onGet?: (args: readonly string[]) => Promise<{
      exitCode: number;
      stdout: string;
      stderr: string;
    }>;
    onLs?: (args: readonly string[]) => Promise<{
      exitCode: number;
      stdout: string;
      stderr: string;
    }>;
    onLogsRun?: (args: readonly string[]) => Promise<{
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
      if (args.includes('herdr.tab=logs')) {
        if (options?.onLogsRun !== undefined) {
          return options.onLogsRun(args);
        }
        return {
          exitCode: 0,
          stdout: JSON.stringify({ address: 'tlogs', state: 'live' }),
          stderr: '',
        };
      }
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
    if (args[0] === 'send' && options?.onSend !== undefined) {
      return options.onSend(args);
    }
    if (args[0] === 'interrupt' && options?.onInterrupt !== undefined) {
      return options.onInterrupt(args);
    }
    if (args[0] === 'get' && options?.onGet !== undefined) {
      return options.onGet(args);
    }
    if (args[0] === 'ls' && options?.onLs !== undefined) {
      return options.onLs(args);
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
    const events = createFakeEventStream();
    const runner = createHerdrCoreRunner({
      process: fakeHc(calls, (specPath, flags) => {
        runArgs = flags;
        if (process.platform !== 'win32') {
          expect(statSync(specPath).mode & 0o777).toBe(0o600);
        }
        void runPaneSpec(specPath).then((code) => {
          events.emitEvent('finished', 't7', 1, {
            exit_code: code,
            reason: 'exited',
          });
        });
      }),
      repoRoot: dir,
      execCommand: ['/usr/local/bin/genba', '__exec'],
      eventStream: () => events.stream,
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
      expect.arrayContaining([
        'run',
        '--bg',
        '--json',
        '--cwd',
        dir,
        '--label',
        'genba=true',
        '--label',
        'genba_workspace=my-repo-/-cell-1',
        '--label',
        'genba_tab=Build:Add_Very-Long-Order-Slug-Name-Here',
        '--label',
        'herdr.space=my-repo-/-cell-1',
        '--label',
        'herdr.tab=Build:Add_Very-Long-Order-Slug-Name-Here',
        '--label',
        'where=my-repo-/-cell-1 / Build:Add_Very-Long-Order-Slug-Name-Here',
      ]),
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
    const events = createFakeEventStream();
    const runner = createHerdrCoreRunner({
      process: fakeHc(
        calls,
        (specPath) => {
          void runPaneSpec(specPath).then((code) => {
            events.emitEvent('finished', 't7', 1, {
              exit_code: code,
              reason: 'exited',
            });
          });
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
      eventStream: () => events.stream,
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
      eventStream: () => createFakeEventStream().stream,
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
    const events = createFakeEventStream();
    const runner = createHerdrCoreRunner({
      process: fakeHc(
        [],
        (specPath) => {
          void runPaneSpec(specPath).then((code) => {
            events.emitEvent('finished', 't7', 1, {
              exit_code: code,
              reason: 'exited',
            });
          });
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
      eventStream: () => events.stream,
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
    const events = createFakeEventStream();
    const runner = createHerdrCoreRunner({
      process: fakeHc(calls, () => {
        // Never invoke runPaneSpec so pidFile is never written.
      }),
      repoRoot: dir,
      execCommand: ['genba', '__exec'],
      eventStream: () => events.stream,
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

  it('routes headless and core pane runs in createRoutingRunner', async () => {
    const started: string[] = [];
    const make = (label: string): RunnerPort => ({
      start: async () => {
        started.push(label);
        return { id: `${label}-1` };
      },
      abort: async () => true,
      wait: async () => ({ exitCode: 0 }),
    });
    const routed = createRoutingRunner(make('headless'), make('core'));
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
      pane: { workspace: 'ws', tab: 'b', logsCommand: 'logs' },
    });

    expect(started).toEqual(['headless', 'core']);
  });

  it('sends feedback with hc send --json without --force', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'herdr-core-send-'));
    const calls: string[][] = [];
    const runner = createHerdrCoreRunner({
      process: fakeHc(
        calls,
        (specPath) => {
          void runPaneSpec(specPath);
        },
        {
          onSend: async () => ({
            exitCode: 0,
            stdout: JSON.stringify({ status: 'sent' }),
            stderr: '',
          }),
        },
      ),
      repoRoot: dir,
      execCommand: ['genba', '__exec'],
      eventStream: () => createFakeEventStream().stream,
    });

    const handle = await runner.start({
      command: process.execPath,
      args: ['-e', 'process.exit(0)'],
      cwd: dir,
      env: {},
      logPath: join(dir, 'build', 'step.log'),
      pane: {
        workspace: 'ws',
        tab: 'build',
        logsCommand: 'logs',
      },
    });
    const ok = await runner.send?.(handle, 'fix the failing test');
    await runner.abort(handle);

    expect(ok).toBe(true);
    const sendCall = calls.find((call) => call[0] === 'send');
    expect(sendCall).toEqual(['send', '--json', 't7', 'fix the failing test']);
    expect(sendCall).not.toContain('--force');
  });

  it('returns false from send on blocked, failed, dead, or unknown terminal', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'herdr-core-send-fail-'));
    let alive = true;
    let sendReply = {
      exitCode: 0,
      stdout: JSON.stringify({ state: 'blocked' }),
      stderr: '',
    };
    const base = fakeHc(
      [],
      (specPath) => {
        void runPaneSpec(specPath);
      },
      {
        onSend: async () => sendReply,
      },
    );
    const runner = createHerdrCoreRunner({
      process: {
        ...base,
        isAlive: () => alive,
      },
      repoRoot: dir,
      execCommand: ['genba', '__exec'],
      eventStream: () => createFakeEventStream().stream,
    });

    const handle = await runner.start({
      command: process.execPath,
      args: ['-e', 'process.exit(0)'],
      cwd: dir,
      env: {},
      logPath: join(dir, 'build', 'step.log'),
      pane: {
        workspace: 'ws',
        tab: 'build',
        logsCommand: 'logs',
      },
    });

    expect(await runner.send?.(handle, 'retry')).toBe(false);

    sendReply = { exitCode: 1, stdout: '', stderr: 'terminal blocked' };
    expect(await runner.send?.(handle, 'retry')).toBe(false);

    sendReply = {
      exitCode: 0,
      stdout: JSON.stringify({ ok: true }),
      stderr: '',
    };
    alive = false;
    expect(await runner.send?.(handle, 'retry')).toBe(false);

    alive = true;
    expect(await runner.send?.({ id: 'hc-missing' }, 'retry')).toBe(false);

    await runner.abort(handle);
  });

  it('interrupts live terminal with hc interrupt --json and returns false when exited', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'herdr-core-interrupt-'));
    const calls: string[][] = [];
    let reply = {
      exitCode: 0,
      stdout: JSON.stringify({ status: 'stopped' }),
      stderr: '',
    };
    const runner = createHerdrCoreRunner({
      process: fakeHc(
        calls,
        (specPath) => {
          void runPaneSpec(specPath);
        },
        {
          onInterrupt: async () => reply,
        },
      ),
      repoRoot: dir,
      execCommand: ['genba', '__exec'],
      eventStream: () => createFakeEventStream().stream,
    });

    const handle = await runner.start({
      command: process.execPath,
      args: ['-e', 'process.exit(0)'],
      cwd: dir,
      env: {},
      logPath: join(dir, 'build', 'step.log'),
      pane: {
        workspace: 'ws',
        tab: 'build',
        logsCommand: 'logs',
      },
    });

    expect(await runner.interrupt?.(handle)).toBe(true);
    expect(calls).toContainEqual(['interrupt', '--json', 't7']);

    reply = {
      exitCode: 0,
      stdout: JSON.stringify({ state: 'exited' }),
      stderr: '',
    };
    expect(await runner.interrupt?.(handle)).toBe(false);
    expect(await runner.interrupt?.({ id: 'hc-missing' })).toBe(false);

    await runner.abort(handle);
  });

  it('forwards send and interrupt to the owning runner and returns false when unsupported', async () => {
    const sent: string[] = [];
    const interrupted: string[] = [];
    const headless: RunnerPort = {
      start: async () => ({ id: 'headless-1' }),
      abort: async () => true,
      wait: async () => ({ exitCode: 0 }),
    };
    const corePane: RunnerPort = {
      start: async () => ({ id: 'core-1' }),
      abort: async () => true,
      wait: async () => ({ exitCode: 0 }),
      send: async (handle, text) => {
        sent.push(`${handle.id}:${text}`);
        return true;
      },
      interrupt: async (handle) => {
        interrupted.push(handle.id);
        return true;
      },
    };
    const routed = createRoutingRunner(headless, corePane);
    const base = {
      command: 'echo',
      args: [],
      cwd: '/tmp',
      env: {},
      logPath: '/tmp/step.log',
    };

    const headlessHandle = await routed.start(base);
    const coreHandle = await routed.start({
      ...base,
      pane: { workspace: 'ws', tab: 'b', logsCommand: 'logs' },
    });

    expect(await routed.send?.(coreHandle, 'fix lint')).toBe(true);
    expect(await routed.interrupt?.(coreHandle)).toBe(true);
    expect(await routed.send?.(headlessHandle, 'fix lint')).toBe(false);
    expect(await routed.interrupt?.(headlessHandle)).toBe(false);
    expect(sent).toEqual(['core-1:fix lint']);
    expect(interrupted).toEqual(['core-1']);
  });

  it('resolves wait from a finished event without polling hc get', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'herdr-core-ev-finish-'));
    const calls: string[][] = [];
    const events = createFakeEventStream();
    const emitted: HerdrCoreFactEvent[] = [];
    const runner = createHerdrCoreRunner({
      process: fakeHc(calls, (specPath) => {
        void runPaneSpec(specPath);
      }),
      repoRoot: dir,
      execCommand: ['genba', '__exec'],
      eventStream: () => events.stream,
      createId: () => 'ev-1',
      now: () => Date.UTC(2026, 11, 21, 17, 0, 0),
      onEvent: (event) => emitted.push(event),
    });

    const handle = await runner.start({
      command: process.execPath,
      args: ['-e', 'setTimeout(() => process.exit(0), 500)'],
      cwd: dir,
      env: {},
      logPath: join(dir, 'build', 'step.log'),
      pane: {
        workspace: 'ws',
        tab: 'build',
        logsCommand: 'logs',
      },
    });
    const waitPromise = runner.wait(handle);
    events.emitEvent('finished', 't7', 12, {
      exit_code: 3,
      reason: 'exited',
      signal: null,
    });
    const outcome = await waitPromise;
    await runner.abort(handle);

    expect(outcome).toEqual({ exitCode: 3 });
    expect(calls.some((call) => call[0] === 'get')).toBe(false);
    expect(emitted).toEqual([
      {
        id: 'ev-1',
        occurredAt: '2026-12-21T17:00:00.000Z',
        type: '[FACT]_HERDR_FINISHED',
        payload: {
          kind: 'finished',
          address: 't7',
          seq: 12,
          exitCode: 3,
          reason: 'exited',
          signal: null,
        },
      },
    ]);
  });

  it('emits normalized UTC fact events without leaking env, secrets, prompts, or argv', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'herdr-core-ev-facts-'));
    const events = createFakeEventStream();
    const emitted: HerdrCoreFactEvent[] = [];
    let seq = 0;
    const runner = createHerdrCoreRunner({
      process: fakeHc([], (specPath) => {
        void runPaneSpec(specPath);
      }),
      repoRoot: dir,
      execCommand: ['genba', '__exec'],
      eventStream: () => events.stream,
      createId: () => `ev-${++seq}`,
      now: () => Date.UTC(2026, 11, 21, 17, 1, 2),
      onEvent: (event) => emitted.push(event),
    });

    const handle = await runner.start({
      command: process.execPath,
      args: ['-e', 'setTimeout(() => process.exit(0), 200)'],
      cwd: dir,
      env: { SECRET_KEY: 'top-secret' },
      logPath: join(dir, 'build', 'step.log'),
      pane: {
        workspace: 'ws',
        tab: 'build',
        logsCommand: 'logs',
      },
    });
    events.emitEvent('created', 't7', 10, {
      address: 't7',
      state: 'live',
      turn: 0,
      argv: ['claude', 'secret prompt'],
      env: { TOKEN: 'leak' },
    });
    events.emitEvent('status', 't7', 11, {
      state: 'working',
      kind: null,
      msg: 'running tests',
      progress: 40,
    });
    events.emitEvent('turn', 't7', 12, { turn: 2 });
    events.emitEvent('lost', 't7', 13, { reason: 'holder_lost' });
    events.emitEvent('restarted', 't7', 14, { state: 'live' });
    events.emitEvent('removed', 't7', 15, {});
    events.emitEvent('title', 't7', 16, { title: 'ignored' });
    events.emitLine(JSON.stringify({ jsonrpc: '2.0', method: 'heartbeat' }));
    await runner.abort(handle);

    const serialized = JSON.stringify(emitted);
    expect(emitted.map((event) => event.type)).toEqual([
      '[FACT]_HERDR_CREATED',
      '[FACT]_HERDR_STATUS',
      '[FACT]_HERDR_TURN',
      '[FACT]_HERDR_LOST',
      '[FACT]_HERDR_RESTARTED',
      '[FACT]_HERDR_REMOVED',
    ]);
    expect(emitted[0]?.occurredAt).toBe('2026-12-21T17:01:02.000Z');
    expect(emitted[1]?.payload.status).toEqual({
      state: 'working',
      kind: null,
      msg: 'running tests',
      progress: 40,
    });
    expect(emitted[2]?.payload.turn).toBe(2);
    expect(emitted[3]?.payload.reason).toBe('holder_lost');
    expect(serialized).not.toContain('secret prompt');
    expect(serialized).not.toContain('argv');
    expect(serialized).not.toContain('leak');
    expect(serialized).not.toContain('top-secret');
  });

  it('recovers from missed events with hc ls snapshot and ignores stale sequences', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'herdr-core-ev-missed-'));
    const calls: string[][] = [];
    const events = createFakeEventStream();
    const emitted: HerdrCoreFactEvent[] = [];
    const runner = createHerdrCoreRunner({
      process: fakeHc(
        calls,
        (specPath) => {
          void runPaneSpec(specPath);
        },
        {
          onLs: async () => ({
            exitCode: 0,
            stdout: JSON.stringify({
              terminals: [{ address: 't7', state: 'finished', exit_code: 7 }],
            }),
            stderr: '',
          }),
        },
      ),
      repoRoot: dir,
      execCommand: ['genba', '__exec'],
      eventStream: () => events.stream,
      onEvent: (event) => emitted.push(event),
    });

    const handle = await runner.start({
      command: process.execPath,
      args: ['-e', 'setTimeout(() => process.exit(0), 500)'],
      cwd: dir,
      env: {},
      logPath: join(dir, 'build', 'step.log'),
      pane: {
        workspace: 'ws',
        tab: 'build',
        logsCommand: 'logs',
      },
    });
    events.emitLine(JSON.stringify({ seq: 20, terminals: [] }));
    events.emitEvent('status', 't7', 19, { state: 'working' });
    events.emitEvent('status', 't7', 20, { state: 'working' });
    const waitPromise = runner.wait(handle);
    events.emitLine(JSON.stringify({ jsonrpc: '2.0', method: 'missed' }));
    const outcome = await waitPromise;
    await runner.abort(handle);

    expect(outcome).toEqual({ exitCode: 7 });
    expect(calls).toContainEqual([
      'ls',
      '--all',
      '--json',
      '--label',
      'genba=true',
    ]);
    expect(emitted).toHaveLength(0);
  });

  it('ends wait as lost when missed snapshot omits the active terminal', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'herdr-core-ev-missing-'));
    const calls: string[][] = [];
    const events = createFakeEventStream();
    const runner = createHerdrCoreRunner({
      process: fakeHc(
        calls,
        (specPath) => {
          void runPaneSpec(specPath);
        },
        {
          onLs: async () => ({
            exitCode: 0,
            stdout: JSON.stringify({
              terminals: [{ address: 't99', state: 'live' }],
            }),
            stderr: '',
          }),
        },
      ),
      repoRoot: dir,
      execCommand: ['genba', '__exec'],
      eventStream: () => events.stream,
    });

    const handle = await runner.start({
      command: process.execPath,
      args: ['-e', 'setTimeout(() => process.exit(0), 500)'],
      cwd: dir,
      env: {},
      logPath: join(dir, 'build', 'step.log'),
      pane: {
        workspace: 'ws',
        tab: 'build',
        logsCommand: 'logs',
      },
    });
    const waitPromise = runner.wait(handle);
    events.emitLine(JSON.stringify({ jsonrpc: '2.0', method: 'missed' }));
    const outcome = await waitPromise;
    await runner.abort(handle);

    expect(outcome).toEqual({ exitCode: -1 });
    expect(calls).toContainEqual([
      'ls',
      '--all',
      '--json',
      '--label',
      'genba=true',
    ]);
  });

  it('resets lastSeq from fresh snapshot after reconnect with lower sequence', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'herdr-core-ev-reset-seq-'));
    const events = createFakeEventStream();
    const emitted: HerdrCoreFactEvent[] = [];
    const runner = createHerdrCoreRunner({
      process: fakeHc([], (specPath) => {
        void runPaneSpec(specPath);
      }),
      repoRoot: dir,
      execCommand: ['genba', '__exec'],
      eventStream: () => events.stream,
      onEvent: (event) => emitted.push(event),
    });

    const handle = await runner.start({
      command: process.execPath,
      args: ['-e', 'setTimeout(() => process.exit(0), 500)'],
      cwd: dir,
      env: {},
      logPath: join(dir, 'build', 'step.log'),
      pane: {
        workspace: 'ws',
        tab: 'build',
        logsCommand: 'logs',
      },
    });
    events.emitLine(JSON.stringify({ seq: 50, terminals: [] }));
    events.emitLine(JSON.stringify({ seq: 1, terminals: [] }));
    const waitPromise = runner.wait(handle);
    events.emitEvent('finished', 't7', 2, { exit_code: 0, reason: 'exited' });
    const outcome = await waitPromise;
    await runner.abort(handle);

    expect(outcome).toEqual({ exitCode: 0 });
    expect(emitted).toHaveLength(1);
    expect(emitted[0]?.payload.seq).toBe(2);
  });

  it('falls back to bounded hc get and reconnects after event stream drops', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'herdr-core-ev-drop-'));
    const calls: string[][] = [];
    const streams: FakeStreamController[] = [];
    let getCalls = 0;
    const runner = createHerdrCoreRunner({
      process: fakeHc(
        calls,
        (specPath) => {
          void runPaneSpec(specPath);
        },
        {
          onGet: async () => {
            getCalls += 1;
            return {
              exitCode: 0,
              stdout: JSON.stringify({
                address: 't7',
                state: getCalls >= 1 ? 'finished' : 'live',
                exit_code: 5,
              }),
              stderr: '',
            };
          },
        },
      ),
      repoRoot: dir,
      execCommand: ['genba', '__exec'],
      eventStream: () => {
        const ctrl = createFakeEventStream();
        streams.push(ctrl);
        return ctrl.stream;
      },
    });

    const handle = await runner.start({
      command: process.execPath,
      args: ['-e', 'setTimeout(() => process.exit(0), 500)'],
      cwd: dir,
      env: {},
      logPath: join(dir, 'build', 'step.log'),
      pane: {
        workspace: 'ws',
        tab: 'build',
        logsCommand: 'logs',
      },
    });
    const waitPromise = runner.wait(handle);
    streams[0]!.drop();
    const outcome = await waitPromise;
    await new Promise((resolve) => setTimeout(resolve, 150));
    await runner.abort(handle);
    await runner.closeFinished?.();

    expect(outcome).toEqual({ exitCode: 5 });
    expect(calls).toContainEqual(['get', '--json', 't7']);
    expect(streams.length).toBeGreaterThanOrEqual(2);
  });

  it('increases reconnect delay across consecutive immediate disconnects and resets after valid JSON', async () => {
    vi.useFakeTimers();
    try {
      const dir = mkdtempSync(join(tmpdir(), 'herdr-core-ev-backoff-'));
      const streams: FakeStreamController[] = [];
      const runner = createHerdrCoreRunner({
        process: fakeHc([], (specPath) => {
          writeFileSync(`${specPath}.pid`, String(process.pid));
        }),
        repoRoot: dir,
        execCommand: ['genba', '__exec'],
        eventStream: () => {
          const ctrl = createFakeEventStream();
          streams.push(ctrl);
          return ctrl.stream;
        },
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
        },
      });

      expect(streams).toHaveLength(1);

      streams[0]!.drop();
      await vi.advanceTimersByTimeAsync(99);
      expect(streams).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(streams).toHaveLength(2);

      streams[1]!.drop();
      await vi.advanceTimersByTimeAsync(199);
      expect(streams).toHaveLength(2);
      await vi.advanceTimersByTimeAsync(1);
      expect(streams).toHaveLength(3);

      streams[2]!.emitLine(
        JSON.stringify({ jsonrpc: '2.0', method: 'heartbeat' }),
      );
      streams[2]!.drop();
      await vi.advanceTimersByTimeAsync(99);
      expect(streams).toHaveLength(3);
      await vi.advanceTimersByTimeAsync(1);
      expect(streams).toHaveLength(4);

      await runner.abort(handle);
      await runner.closeFinished?.();
    } finally {
      vi.useRealTimers();
    }
  });

  it('ignores malformed NDJSON lines without crashing', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'herdr-core-ev-bad-'));
    const events = createFakeEventStream();
    const emitted: HerdrCoreFactEvent[] = [];
    const runner = createHerdrCoreRunner({
      process: fakeHc([], (specPath) => {
        void runPaneSpec(specPath);
      }),
      repoRoot: dir,
      execCommand: ['genba', '__exec'],
      eventStream: () => events.stream,
      onEvent: (event) => emitted.push(event),
    });

    const handle = await runner.start({
      command: process.execPath,
      args: ['-e', 'setTimeout(() => process.exit(0), 500)'],
      cwd: dir,
      env: {},
      logPath: join(dir, 'build', 'step.log'),
      pane: {
        workspace: 'ws',
        tab: 'build',
        logsCommand: 'logs',
      },
    });
    const waitPromise = runner.wait(handle);
    events.emitLine('not-json{{{');
    events.emitLine('[]');
    events.emitLine('{"jsonrpc":"2.0","method":"event","params":"bad"}');
    events.emitEvent('finished', 't7', 1, { exit_code: 0, reason: 'exited' });
    const outcome = await waitPromise;
    await runner.abort(handle);

    expect(outcome).toEqual({ exitCode: 0 });
    expect(emitted).toHaveLength(1);
    expect(emitted[0]?.type).toBe('[FACT]_HERDR_FINISHED');
  });

  it('starts event stream lazily once per runner and tears it down on abort signal or closeFinished', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'herdr-core-ev-life-'));
    const controller = new AbortController();
    const streams: FakeStreamController[] = [];
    let openCalls = 0;
    const runner = createHerdrCoreRunner({
      process: fakeHc([], (specPath) => {
        void runPaneSpec(specPath);
      }),
      repoRoot: dir,
      execCommand: ['genba', '__exec'],
      signal: controller.signal,
      eventStream: () => {
        openCalls += 1;
        const ctrl = createFakeEventStream();
        streams.push(ctrl);
        return ctrl.stream;
      },
    });

    expect(openCalls).toBe(0);

    const handle = await runner.start({
      command: process.execPath,
      args: ['-e', 'setTimeout(() => process.exit(0), 500)'],
      cwd: dir,
      env: {},
      logPath: join(dir, 'build', 'step.log'),
      pane: {
        workspace: 'ws',
        tab: 'build',
        logsCommand: 'logs',
      },
    });
    expect(openCalls).toBe(1);

    await runner.abort(handle);
    expect(streams[0]?.closed()).toBe(false);

    controller.abort();
    expect(streams[0]?.closed()).toBe(true);

    const secondStream = createFakeEventStream();
    const runner2 = createHerdrCoreRunner({
      process: fakeHc([], (specPath) => {
        void runPaneSpec(specPath);
      }),
      repoRoot: dir,
      execCommand: ['genba', '__exec'],
      eventStream: () => secondStream.stream,
    });
    const handle2 = await runner2.start({
      command: process.execPath,
      args: ['-e', 'setTimeout(() => process.exit(0), 500)'],
      cwd: dir,
      env: {},
      logPath: join(dir, 'build', 'step2.log'),
      pane: {
        workspace: 'ws',
        tab: 'build-2',
        logsCommand: 'logs',
      },
    });
    await runner2.abort(handle2);
    await runner2.closeFinished?.();
    expect(secondStream.closed()).toBe(true);
  });

  it('spawns one logs terminal per workspace with quoted argv and skips duplicates when live', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'herdr-core-logs-'));
    const calls: string[][] = [];
    let logsLive = false;
    const logsRuns: string[][] = [];
    const runner = createHerdrCoreRunner({
      process: fakeHc(
        calls,
        (specPath) => {
          void runPaneSpec(specPath);
        },
        {
          onLs: async () => ({
            exitCode: 0,
            stdout: JSON.stringify({
              terminals: logsLive ? [{ address: 'tlogs', state: 'live' }] : [],
            }),
            stderr: '',
          }),
          onLogsRun: async (args) => {
            logsLive = true;
            logsRuns.push([...args]);
            return {
              exitCode: 0,
              stdout: JSON.stringify({ address: 'tlogs', state: 'live' }),
              stderr: '',
            };
          },
        },
      ),
      repoRoot: dir,
      execCommand: ['genba', '__exec'],
      eventStream: () => createFakeEventStream().stream,
    });

    const first = await runner.start({
      command: process.execPath,
      args: ['-e', 'process.exit(0)'],
      cwd: dir,
      env: {},
      logPath: join(dir, 'build', 'step1.log'),
      pane: {
        workspace: 'my repo / cell 1',
        tab: 'build-1',
        logsCommand: "'/tmp/it'\\''s genba' watch --full --clear --cell cell-1",
      },
    });
    const second = await runner.start({
      command: process.execPath,
      args: ['-e', 'process.exit(0)'],
      cwd: dir,
      env: {},
      logPath: join(dir, 'build', 'step2.log'),
      pane: {
        workspace: 'my repo / cell 1',
        tab: 'build-2',
        logsCommand: "'/tmp/it'\\''s genba' watch --full --clear --cell cell-1",
      },
    });

    await runner.abort(first);
    await runner.abort(second);
    await runner.closeFinished?.();

    expect(calls).toContainEqual([
      'ls',
      '--json',
      '--label',
      'genba=true',
      '--label',
      'genba_workspace=my-repo-/-cell-1',
      '--label',
      'herdr.tab=logs',
    ]);
    expect(logsRuns).toHaveLength(1);
    const sep = logsRuns[0]!.indexOf('--');
    const flags = logsRuns[0]!.slice(0, sep);
    const argv = logsRuns[0]!.slice(sep + 1);
    expect(flags).toEqual(
      expect.arrayContaining([
        'run',
        '--bg',
        '--json',
        '--label',
        'genba=true',
        '--label',
        'genba_workspace=my-repo-/-cell-1',
        '--label',
        'genba_tab=logs',
        '--label',
        'herdr.space=my-repo-/-cell-1',
        '--label',
        'herdr.tab=logs',
        '--label',
        'where=my-repo-/-cell-1 / logs',
      ]),
    );
    expect(argv).toEqual([
      "/tmp/it's genba",
      'watch',
      '--full',
      '--clear',
      '--cell',
      'cell-1',
    ]);
    expect(calls).not.toContainEqual(['rm', 'tlogs']);
    expect(calls).not.toContainEqual(['kill', 'tlogs']);
  });

  it('ignores logs spawn failure so station start still succeeds', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'herdr-core-logs-fail-'));
    const calls: string[][] = [];
    const runner = createHerdrCoreRunner({
      process: fakeHc(
        calls,
        (specPath) => {
          void runPaneSpec(specPath);
        },
        {
          onLs: async () => ({
            exitCode: 0,
            stdout: JSON.stringify({ terminals: [] }),
            stderr: '',
          }),
          onLogsRun: async () => {
            throw new Error('logs spawn crashed');
          },
        },
      ),
      repoRoot: dir,
      execCommand: ['genba', '__exec'],
      eventStream: () => createFakeEventStream().stream,
    });

    const handle = await runner.start({
      command: process.execPath,
      args: ['-e', 'process.exit(0)'],
      cwd: dir,
      env: {},
      logPath: join(dir, 'build', 'step.log'),
      pane: {
        workspace: 'ws',
        tab: 'build',
        logsCommand: 'genba watch --full --cell cell-1',
      },
    });
    await runner.abort(handle);

    expect(handle.id).toBe('hc-1');
  });

  it('renames herdr-app spaces and tabs for logs and stations, deduplicating space renames per workspace', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'herdr-core-rename-'));
    const commands: string[][] = [];
    const base = fakeHc([], (specPath) => {
      void runPaneSpec(specPath);
    });
    const runner = createHerdrCoreRunner({
      process: {
        ...base,
        run: async (command, args, cwd) => {
          commands.push([command, ...args]);
          if (command === 'herdr-app') {
            return { exitCode: 0, stdout: '', stderr: '' };
          }
          return base.run(command, args, cwd);
        },
      },
      repoRoot: dir,
      execCommand: ['genba', '__exec'],
      eventStream: () => createFakeEventStream().stream,
    });

    const first = await runner.start({
      command: process.execPath,
      args: ['-e', 'process.exit(0)'],
      cwd: dir,
      env: {},
      logPath: join(dir, 'build', 'step1.log'),
      pane: {
        workspace: 'my repo / cell 1',
        tab: 'build:my-order',
        logsCommand: 'genba logs',
      },
    });
    const second = await runner.start({
      command: process.execPath,
      args: ['-e', 'process.exit(0)'],
      cwd: dir,
      env: {},
      logPath: join(dir, 'review', 'step2.log'),
      pane: {
        workspace: 'my repo / cell 1',
        tab: 'review:my-order',
        logsCommand: 'genba logs',
      },
    });
    const third = await runner.start({
      command: process.execPath,
      args: ['-e', 'process.exit(0)'],
      cwd: dir,
      env: {},
      logPath: join(dir, 'build', 'step3.log'),
      pane: {
        workspace: 'other-ws',
        tab: 'build:other-order',
        logsCommand: 'genba logs',
      },
    });

    await runner.abort(first);
    await runner.abort(second);
    await runner.abort(third);

    const appCalls = commands.filter((entry) => entry[0] === 'herdr-app');
    expect(appCalls).toEqual([
      [
        'herdr-app',
        'do',
        'space.rename',
        '--id',
        'my-repo-/-cell-1',
        '--name',
        'my-repo-/-cell-1',
      ],
      ['herdr-app', 'do', 'tab.rename', '--id', 'logs', '--name', 'logs'],
      [
        'herdr-app',
        'do',
        'tab.rename',
        '--id',
        'build:my-order',
        '--name',
        'build:my-order',
      ],
      ['herdr-app', 'do', 'tab.rename', '--id', 'logs', '--name', 'logs'],
      [
        'herdr-app',
        'do',
        'tab.rename',
        '--id',
        'review:my-order',
        '--name',
        'review:my-order',
      ],
      [
        'herdr-app',
        'do',
        'space.rename',
        '--id',
        'other-ws',
        '--name',
        'other-ws',
      ],
      ['herdr-app', 'do', 'tab.rename', '--id', 'logs', '--name', 'logs'],
      [
        'herdr-app',
        'do',
        'tab.rename',
        '--id',
        'build:other-order',
        '--name',
        'build:other-order',
      ],
    ]);
  });

  it('ignores missing or failing herdr-app during logs creation and station start', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'herdr-core-rename-fail-'));
    const base = fakeHc([], (specPath) => {
      void runPaneSpec(specPath);
    });
    let failWithThrow = true;
    const runner = createHerdrCoreRunner({
      process: {
        ...base,
        run: async (command, args, cwd) => {
          if (command === 'herdr-app') {
            if (failWithThrow) {
              throw new Error('ENOENT: herdr-app not found');
            }
            return { exitCode: 1, stdout: '', stderr: 'no window' };
          }
          return base.run(command, args, cwd);
        },
      },
      repoRoot: dir,
      execCommand: ['genba', '__exec'],
      eventStream: () => createFakeEventStream().stream,
    });

    const first = await runner.start({
      command: process.execPath,
      args: ['-e', 'process.exit(0)'],
      cwd: dir,
      env: {},
      logPath: join(dir, 'build', 'step1.log'),
      pane: {
        workspace: 'ws-missing',
        tab: 'build:first',
        logsCommand: 'genba logs',
      },
    });
    failWithThrow = false;
    const second = await runner.start({
      command: process.execPath,
      args: ['-e', 'process.exit(0)'],
      cwd: dir,
      env: {},
      logPath: join(dir, 'build', 'step2.log'),
      pane: {
        workspace: 'ws-nonzero',
        tab: 'build:second',
        logsCommand: 'genba logs',
      },
    });

    await runner.abort(first);
    await runner.abort(second);

    expect(first.id).toBe('hc-1');
    expect(second.id).toBe('hc-2');
  });

  it('forwards closeFinished through the routing runner', async () => {
    const closeHeadless = vi.fn(async () => undefined);
    const closeCore = vi.fn(async () => undefined);
    const headless: RunnerPort = {
      start: async () => ({ id: 'h-1' }),
      abort: async () => true,
      wait: async () => ({ exitCode: 0 }),
      closeFinished: closeHeadless,
    };
    const core: RunnerPort = {
      start: async () => ({ id: 'c-1' }),
      abort: async () => true,
      wait: async () => ({ exitCode: 0 }),
      closeFinished: closeCore,
    };
    const routed = createRoutingRunner(headless, core);

    await routed.closeFinished?.();

    expect(closeHeadless).toHaveBeenCalledTimes(1);
    expect(closeCore).toHaveBeenCalledTimes(1);
  });

  it('tracks status and turn events, deduplicates repeats, and stops after abort', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'herdr-core-status-'));
    const events = createFakeEventStream();
    const statuses: AgentStatusEvent[] = [];
    const runner = createHerdrCoreRunner({
      process: fakeHc([], (specPath) => {
        void runPaneSpec(specPath);
      }),
      repoRoot: dir,
      execCommand: ['genba', '__exec'],
      eventStream: () => events.stream,
    });

    const handle = await runner.start({
      command: process.execPath,
      args: ['-e', 'setTimeout(() => process.exit(0), 500)'],
      cwd: dir,
      env: {},
      logPath: join(dir, 'build', 'step.log'),
      onStatus: (event) => statuses.push(event),
      pane: {
        workspace: 'ws',
        tab: 'build',
        logsCommand: 'logs',
      },
    });
    events.emitEvent('status', 't7', 1, { state: 'working', msg: 'editing' });
    events.emitEvent('status', 't7', 2, { state: 'working', msg: 'editing' });
    events.emitEvent('status', 't7', 3, { status: 'unknown-state' });
    events.emitEvent('turn', 't7', 4, { turn: 1 });
    events.emitEvent('status', 't7', 5, { status: 'blocked', msg: 'confirm?' });
    events.emitEvent('status', 't7', 6, { state: 'done' });
    await runner.abort(handle);
    events.emitEvent('status', 't7', 7, { state: 'error', msg: 'after abort' });

    expect(statuses).toEqual([
      { status: 'working', turn: 0, msg: 'editing' },
      { status: 'blocked', turn: 1, msg: 'confirm?' },
      { status: 'done', turn: 1 },
    ]);
  });

  it('reports status and turn from hc get fallback when event stream drops', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'herdr-core-status-get-'));
    const streams: FakeStreamController[] = [];
    const statuses: AgentStatusEvent[] = [];
    let getCalls = 0;
    const runner = createHerdrCoreRunner({
      process: fakeHc(
        [],
        (specPath) => {
          void runPaneSpec(specPath);
        },
        {
          onGet: async () => {
            getCalls += 1;
            if (getCalls === 1) {
              return {
                exitCode: 0,
                stdout: JSON.stringify({
                  address: 't7',
                  state: 'live',
                  turn: 2,
                  status: { state: 'blocked', msg: 'awaiting approval' },
                }),
                stderr: '',
              };
            }
            return {
              exitCode: 0,
              stdout: JSON.stringify({
                address: 't7',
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
      eventStream: () => {
        const ctrl = createFakeEventStream();
        streams.push(ctrl);
        if (streams.length === 2) {
          queueMicrotask(() => ctrl.drop());
        }
        return ctrl.stream;
      },
    });

    const handle = await runner.start({
      command: process.execPath,
      args: ['-e', 'setTimeout(() => process.exit(0), 500)'],
      cwd: dir,
      env: {},
      logPath: join(dir, 'build', 'step.log'),
      onStatus: (event) => statuses.push(event),
      pane: {
        workspace: 'ws',
        tab: 'build',
        logsCommand: 'logs',
      },
    });
    const waitPromise = runner.wait(handle);
    streams[0]!.drop();
    const outcome = await waitPromise;
    await runner.abort(handle);
    await runner.closeFinished?.();

    expect(outcome).toEqual({ exitCode: 0 });
    expect(statuses).toEqual([
      { status: 'blocked', turn: 2, msg: 'awaiting approval' },
    ]);
  });

  it('forwards onStatus through routing runner to core and ignores it in headless', async () => {
    const received: string[] = [];
    const headless: RunnerPort = {
      start: async () => ({ id: 'h-1' }),
      abort: async () => true,
      wait: async () => ({ exitCode: 0 }),
    };
    const core: RunnerPort = {
      start: async (spec) => {
        spec.onStatus?.({ status: 'working', turn: 0 });
        return { id: 'c-1' };
      },
      abort: async () => true,
      wait: async () => ({ exitCode: 0 }),
    };
    const routed = createRoutingRunner(headless, core);
    const onStatus = (event: AgentStatusEvent): void => {
      received.push(`${event.status}:${event.turn}`);
    };

    await routed.start({
      command: 'echo',
      args: [],
      cwd: '/tmp',
      env: {},
      logPath: '/tmp/h.log',
      onStatus,
    });
    await routed.start({
      command: 'echo',
      args: [],
      cwd: '/tmp',
      env: {},
      logPath: '/tmp/c.log',
      onStatus,
      pane: { workspace: 'ws', tab: 'build', logsCommand: 'logs' },
    });

    expect(received).toEqual(['working:0']);
  });

  it('emits foreground fact with concise command name and strips arguments', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'hc-fg-'));
    const facts: HerdrCoreFactEvent[] = [];
    const streams: FakeStreamController[] = [];
    const runner = createHerdrCoreRunner({
      process: fakeHc(
        [],
        (specPath) => {
          const spec = JSON.parse(readFileSync(specPath, 'utf8')) as {
            pidFile: string;
            exitFile: string;
          };
          writeFileSync(spec.pidFile, String(process.pid));
          writeFileSync(spec.exitFile, '0');
        },
        {
          onRead: async () => ({ exitCode: 0, stdout: '', stderr: '' }),
        },
      ),
      repoRoot: dir,
      execCommand: ['genba', '__exec'],
      onEvent: (event) => facts.push(event),
      eventStream: () => {
        const ctrl = createFakeEventStream();
        streams.push(ctrl);
        return ctrl.stream;
      },
    });

    const handle = await runner.start({
      command: process.execPath,
      args: ['-e', 'process.exit(0)'],
      cwd: dir,
      env: {},
      logPath: join(dir, 'build', 'step.log'),
      pane: { workspace: 'ws', tab: 'build', logsCommand: 'logs' },
    });
    streams[0]!.emitEvent('foreground', 'term-1', 1, {
      command: '/usr/bin/node script.js --token=sk-secret-value',
    });
    streams[0]!.emitEvent('foreground', 'term-1', 2, {
      name: 'vitest',
    });
    await runner.wait(handle);
    await runner.abort(handle);
    await runner.closeFinished?.();

    const fgFacts = facts.filter((f) => f.type === '[FACT]_HERDR_FOREGROUND');
    expect(fgFacts).toHaveLength(2);
    expect(fgFacts[0]!.payload.foreground).toBe('node');
    expect(fgFacts[1]!.payload.foreground).toBe('vitest');
  });

  it('forwards --if idle on send and returns false on status mismatch exit 10', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'herdr-core-send-if-'));
    const calls: string[][] = [];
    let reply = {
      exitCode: 0,
      stdout: JSON.stringify({ started: false, status: 'idle', turn: 1 }),
      stderr: '',
    };
    const runner = createHerdrCoreRunner({
      process: fakeHc(
        calls,
        (specPath) => {
          void runPaneSpec(specPath);
        },
        {
          onSend: async () => reply,
        },
      ),
      repoRoot: dir,
      execCommand: ['genba', '__exec'],
      eventStream: () => createFakeEventStream().stream,
    });

    const handle = await runner.start({
      command: process.execPath,
      args: ['-e', 'process.exit(0)'],
      cwd: dir,
      env: {},
      logPath: join(dir, 'build', 'step.log'),
      pane: {
        workspace: 'ws',
        tab: 'build',
        logsCommand: 'logs',
      },
    });

    expect(
      await runner.send?.(handle, 'report now', { ifStatus: 'idle' }),
    ).toBe(true);
    expect(calls).toContainEqual([
      'send',
      '--json',
      '--if',
      'idle',
      't7',
      'report now',
    ]);

    reply = {
      exitCode: 10,
      stdout: '',
      stderr: JSON.stringify({
        error: {
          hint: 'nothing was typed',
          kind: 'status_mismatch',
          message: 't7 is working, not idle',
        },
      }),
    };
    expect(
      await runner.send?.(handle, 'report now', { ifStatus: 'idle' }),
    ).toBe(false);

    await runner.abort(handle);
  });

  it('forwards send options through routing runner to owning runner', async () => {
    const calls: Array<{ id: string; text: string; ifStatus?: string }> = [];
    const headless: RunnerPort = {
      start: async () => ({ id: 'h-1' }),
      abort: async () => true,
      wait: async () => ({ exitCode: 0 }),
    };
    const core: RunnerPort = {
      start: async () => ({ id: 'c-1' }),
      abort: async () => true,
      wait: async () => ({ exitCode: 0 }),
      send: async (handle, text, options) => {
        calls.push({ id: handle.id, text, ifStatus: options?.ifStatus });
        return true;
      },
    };
    const routed = createRoutingRunner(headless, core);
    const coreHandle = await routed.start({
      command: 'echo',
      args: [],
      cwd: '/tmp',
      env: {},
      logPath: '/tmp/c.log',
      pane: { workspace: 'ws', tab: 'build', logsCommand: 'logs' },
    });

    expect(await routed.send?.(coreHandle, 'nudge', { ifStatus: 'idle' })).toBe(
      true,
    );
    expect(calls).toEqual([{ id: 'c-1', text: 'nudge', ifStatus: 'idle' }]);
  });
});
