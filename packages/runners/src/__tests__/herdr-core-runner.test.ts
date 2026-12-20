import { existsSync, mkdtempSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createProcessAdapter } from '@repo/host/process/spawn';
import type { ProcessPort } from '@repo/host/ports/process.port';
import { createHerdrCoreRunner } from '../herdr-core.ts';
import { runPaneSpec } from '../pane-exec.ts';
import { createRoutingRunner } from '../routing.ts';
import type { RunnerPort } from '../runner.port.ts';

const PRINT_ENV_AND_CHECK_SPEC = [
  'const fs = require("node:fs");',
  'const out = { env: process.env, specExists: fs.existsSync(process.argv[1]) };',
  'fs.writeFileSync(process.argv[2], JSON.stringify(out));',
].join(' ');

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
});
