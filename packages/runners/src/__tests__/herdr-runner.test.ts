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
import { antigravityRunner } from '../antigravity.ts';
import { createHerdrRunner } from '../herdr.ts';
import { CLEAR_SCREEN, runPaneSpec } from '../pane-exec.ts';
import { createRoutingRunner } from '../routing.ts';
import type { RunnerPort } from '../runner.port.ts';
import { createProcessAdapter } from '@repo/host/process/spawn';
import type { ProcessPort } from '@repo/host/ports/process.port';

const PRINT_ENV_AND_CHECK_SPEC = [
  'const fs = require("node:fs");',
  'const out = { env: process.env, specExists: fs.existsSync(process.argv[1]) };',
  'fs.writeFileSync(process.argv[2], JSON.stringify(out));',
].join(' ');

const unquoteArg = (commandLine: string): string => {
  const match = /(?:'([^']*)'|"([^"]*)"|(\S+))$/.exec(commandLine.trim());
  return match?.[1] ?? match?.[2] ?? match?.[3] ?? '';
};

const fakeHerdr = (
  commands: string[],
  onPaneRun: (specPath: string) => void,
  onPaneRead?: () => Promise<{
    exitCode: number;
    stdout: string;
    stderr: string;
  }>,
): ProcessPort => ({
  ...createProcessAdapter(),
  isAlive: () => true,
  isGroupAlive: () => false,
  signalGroup: () => undefined,
  run: async (_command, args) => {
    const reply = (stdout: string) => ({ exitCode: 0, stdout, stderr: '' });
    if (args[1] === 'create') {
      return reply('{"tab_id":"tab-1","pane_id":"pane-1"}');
    }
    if (args[1] === 'run') {
      const commandLine = args[3]!;
      commands.push(commandLine);
      onPaneRun(unquoteArg(commandLine));
      return reply('');
    }
    if (args[1] === 'read' && onPaneRead !== undefined) {
      return onPaneRead();
    }
    return reply('');
  },
});

describe('pane-exec', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('returns 127 when spec path is missing or invalid', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pane-exec-'));
    const missing = await runPaneSpec(join(dir, 'missing.json'));
    expect(missing).toBe(127);

    const badSpec = join(dir, 'bad.json');
    const exitFile = join(dir, 'bad.exit');
    writeFileSync(badSpec, JSON.stringify({ exitFile, command: '' }));
    const invalid = await runPaneSpec(badSpec);

    expect(invalid).toBe(127);
    expect(existsSync(badSpec)).toBe(false);
    expect(readFileSync(exitFile, 'utf8')).toBe('127');
  });

  it('unlinks spec before spawning, writes pidFile and exitFile, and isolates env', async () => {
    vi.stubEnv('GITHUB_TOKEN', 'fake-github-token');
    const dir = mkdtempSync(join(tmpdir(), 'pane-exec-'));
    const specPath = join(dir, 'spec.json');
    const pidFile = join(dir, 'run.pid');
    const exitFile = join(dir, 'run.exit');
    const outFile = join(dir, 'out.json');

    writeFileSync(
      specPath,
      JSON.stringify({
        cwd: dir,
        env: { CUSTOM_VAR: 'hello' },
        command: process.execPath,
        args: ['-e', PRINT_ENV_AND_CHECK_SPEC, specPath, outFile],
        pidFile,
        exitFile,
      }),
    );

    const code = await runPaneSpec(specPath);
    const recorded = JSON.parse(readFileSync(outFile, 'utf8')) as {
      env: Record<string, string>;
      specExists: boolean;
    };

    expect(code).toBe(0);
    expect(existsSync(specPath)).toBe(false);
    expect(recorded.specExists).toBe(false);
    expect(recorded.env['CUSTOM_VAR']).toBe('hello');
    expect(recorded.env).not.toHaveProperty('GITHUB_TOKEN');
    expect(readFileSync(pidFile, 'utf8')).toBe(String(process.pid));
    expect(readFileSync(exitFile, 'utf8')).toBe('0');
  });

  it('writes clear sequence before spawning when TTY is true and skips it when false', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pane-exec-clear-'));
    const pidFile = join(dir, 'run.pid');
    const exitFile = join(dir, 'run.exit');
    const outFile = join(dir, 'out.txt');
    const writeSpec = (specPath: string) =>
      writeFileSync(
        specPath,
        JSON.stringify({
          cwd: dir,
          env: {},
          command: process.execPath,
          args: [
            '-e',
            'require("node:fs").writeFileSync(process.argv[1], "child")',
            outFile,
          ],
          pidFile,
          exitFile,
        }),
      );

    const ttyChunks: string[] = [];
    let childExistedDuringClear = true;
    const ttySpec = join(dir, 'tty.json');
    writeSpec(ttySpec);
    const ttyCode = await runPaneSpec(ttySpec, {
      isTTY: true,
      write: (chunk) => {
        childExistedDuringClear = existsSync(outFile);
        ttyChunks.push(chunk);
      },
    });

    expect(ttyCode).toBe(0);
    expect(ttyChunks).toEqual([CLEAR_SCREEN]);
    expect(childExistedDuringClear).toBe(false);
    expect(readFileSync(outFile, 'utf8')).toBe('child');

    const pipeChunks: string[] = [];
    const pipeSpec = join(dir, 'pipe.json');
    writeSpec(pipeSpec);
    const pipeCode = await runPaneSpec(pipeSpec, {
      isTTY: false,
      write: (chunk) => pipeChunks.push(chunk),
    });

    expect(pipeCode).toBe(0);
    expect(pipeChunks).toEqual([]);
  });
});

describe('herdr runner', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('runs the agent via execCommand without bash and strips GITHUB_TOKEN', async () => {
    vi.stubEnv('GITHUB_TOKEN', 'fake-github-token');
    const dir = mkdtempSync(join(tmpdir(), 'herdr-'));
    const outFile = join(dir, 'out.json');
    const commands: string[] = [];
    const runner = createHerdrRunner({
      process: fakeHerdr(commands, (specPath) => {
        if (process.platform !== 'win32') {
          expect(statSync(specPath).mode & 0o777).toBe(0o600);
        }
        void runPaneSpec(specPath);
      }),
      workspaces: { ensure: async () => 'ws-1', remove: async () => undefined },
      repoRoot: dir,
      execCommand: ['/usr/local/bin/genba', '__exec'],
    });

    const handle = await runner.start({
      command: process.execPath,
      args: [
        '-e',
        PRINT_ENV_AND_CHECK_SPEC,
        join(dir, 'build', `herdr-1-${process.pid}.json`),
        outFile,
      ],
      cwd: dir,
      env: { FAKE_RUN_VAR: 'set' },
      logPath: join(dir, 'build', 'step.log'),
      pane: { workspace: 'ws', tab: 'build', logsCommand: 'logs' },
    });
    const outcome = await runner.wait(handle);
    await runner.abort(handle);

    const recorded = JSON.parse(readFileSync(outFile, 'utf8')) as {
      env: Record<string, string>;
      specExists: boolean;
    };

    expect(commands[0]).toContain('/usr/local/bin/genba __exec ');
    expect(commands[0]).not.toContain('bash');
    expect(handle.marker).toMatch(/herdr-1-\d+\.json$/);
    expect(outcome.exitCode).toBe(0);
    expect(recorded.specExists).toBe(false);
    expect(recorded.env).not.toHaveProperty('GITHUB_TOKEN');
    expect(recorded.env).toHaveProperty('PATH');
    expect(recorded.env['FAKE_RUN_VAR']).toBe('set');
    expect(existsSync(handle.marker!)).toBe(false);
    expect(existsSync(`${handle.marker!}.pid`)).toBe(false);
    expect(existsSync(`${handle.marker!}.exit`)).toBe(false);
  });

  it('returns non-zero exit codes and handles missing commands without hanging wait', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'herdr-fail-'));
    const commands: string[] = [];
    const runner = createHerdrRunner({
      process: fakeHerdr(commands, (specPath) => {
        void runPaneSpec(specPath);
      }),
      workspaces: { ensure: async () => 'ws-1', remove: async () => undefined },
      repoRoot: dir,
      execCommand: ['genba', '__exec'],
    });

    const nonZeroHandle = await runner.start({
      command: process.execPath,
      args: ['-e', 'process.exit(42)'],
      cwd: dir,
      env: {},
      logPath: join(dir, 'build', 'step1.log'),
      pane: { workspace: 'ws', tab: 'build', logsCommand: 'logs' },
    });
    expect(await runner.wait(nonZeroHandle)).toEqual({ exitCode: 42 });
    await runner.abort(nonZeroHandle);

    const missingHandle = await runner.start({
      command: join(dir, 'does-not-exist-binary'),
      args: [],
      cwd: dir,
      env: {},
      logPath: join(dir, 'build', 'step2.log'),
      pane: { workspace: 'ws', tab: 'build', logsCommand: 'logs' },
    });
    expect(await runner.wait(missingHandle)).toEqual({ exitCode: 127 });
    await runner.abort(missingHandle);
  });

  it('saves pane screen on normal and non-zero exits for session parsing', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'herdr-screen-'));
    const screens = [
      'done\nResume with: agy --conversation=conv-abc-123\n',
      'failed\nResume with: agy --conversation=conv-fail-9\n',
    ];
    let reads = 0;
    const runner = createHerdrRunner({
      process: fakeHerdr(
        [],
        (specPath) => {
          void runPaneSpec(specPath);
        },
        async () => ({
          exitCode: 0,
          stdout: screens[reads++] ?? '',
          stderr: '',
        }),
      ),
      workspaces: { ensure: async () => 'ws-1', remove: async () => undefined },
      repoRoot: dir,
      execCommand: ['genba', '__exec'],
    });

    const okLog = join(dir, 'build', 'ok.log');
    const okHandle = await runner.start({
      command: process.execPath,
      args: ['-e', 'process.exit(0)'],
      cwd: dir,
      env: {},
      logPath: okLog,
      pane: { workspace: 'ws', tab: 'build', logsCommand: 'logs' },
    });
    expect(await runner.wait(okHandle)).toEqual({ exitCode: 0 });
    expect(readFileSync(okLog, 'utf8')).toBe(screens[0]);
    expect(
      antigravityRunner.parseOutput?.(readFileSync(okLog, 'utf8')),
    ).toEqual({
      session: {
        id: 'conv-abc-123',
        command: 'agy --conversation=conv-abc-123',
      },
    });
    await runner.abort(okHandle);

    const failLog = join(dir, 'build', 'fail.log');
    const failHandle = await runner.start({
      command: process.execPath,
      args: ['-e', 'process.exit(7)'],
      cwd: dir,
      env: {},
      logPath: failLog,
      pane: { workspace: 'ws', tab: 'build', logsCommand: 'logs' },
    });
    expect(await runner.wait(failHandle)).toEqual({ exitCode: 7 });
    expect(readFileSync(failLog, 'utf8')).toBe(screens[1]);
    await runner.abort(failHandle);

    expect(reads).toBe(2);
  });

  it('does not double-save or overwrite logPath when abort runs before wait', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'herdr-abort-'));
    let reads = 0;
    let alive = true;
    const runner = createHerdrRunner({
      process: {
        ...fakeHerdr(
          [],
          (specPath) => {
            void runPaneSpec(specPath);
          },
          async () => ({
            exitCode: 0,
            stdout: `capture-${++reads}`,
            stderr: '',
          }),
        ),
        isGroupAlive: () => alive,
        signalGroup: () => {
          alive = false;
        },
      },
      workspaces: { ensure: async () => 'ws-1', remove: async () => undefined },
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
      pane: { workspace: 'ws', tab: 'build', logsCommand: 'logs' },
    });
    const waitPromise = runner.wait(handle);
    const stopped = await runner.abort(handle);
    const outcome = await waitPromise;

    expect(stopped).toBe(true);
    expect(reads).toBe(1);
    expect(readFileSync(logPath, 'utf8')).toBe('capture-1');
    expect([0, -1]).toContain(outcome.exitCode);
  });

  it('returns exitCode when pane read fails or throws during wait', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'herdr-read-fail-'));
    let mode: 'nonzero' | 'throw' = 'nonzero';
    const runner = createHerdrRunner({
      process: fakeHerdr(
        [],
        (specPath) => {
          void runPaneSpec(specPath);
        },
        async () => {
          if (mode === 'throw') throw new Error('pane closed');
          return { exitCode: 1, stdout: '', stderr: 'no such pane' };
        },
      ),
      workspaces: { ensure: async () => 'ws-1', remove: async () => undefined },
      repoRoot: dir,
      execCommand: ['genba', '__exec'],
    });

    const firstLog = join(dir, 'build', 'first.log');
    const first = await runner.start({
      command: process.execPath,
      args: ['-e', 'process.exit(0)'],
      cwd: dir,
      env: {},
      logPath: firstLog,
      pane: { workspace: 'ws', tab: 'build', logsCommand: 'logs' },
    });
    expect(await runner.wait(first)).toEqual({ exitCode: 0 });
    expect(existsSync(firstLog)).toBe(false);
    await runner.abort(first);

    mode = 'throw';
    const secondLog = join(dir, 'build', 'second.log');
    const second = await runner.start({
      command: process.execPath,
      args: ['-e', 'process.exit(9)'],
      cwd: dir,
      env: {},
      logPath: secondLog,
      pane: { workspace: 'ws', tab: 'build', logsCommand: 'logs' },
    });
    expect(await runner.wait(second)).toEqual({ exitCode: 9 });
    expect(existsSync(secondLog)).toBe(false);
    await runner.abort(second);
  });

  it('reads pane screen after stopping process group in abort and keeps tab open until next start', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'herdr-abort-after-stop-'));
    const events: string[] = [];
    let alive = true;
    const base = fakeHerdr(
      [],
      (specPath) => {
        void runPaneSpec(specPath);
      },
      async () => {
        events.push('read');
        return {
          exitCode: 0,
          stdout: alive
            ? 'running...\n'
            : 'stopped\nResume with: agy --conversation=conv-stop-42\n',
          stderr: '',
        };
      },
    );
    const runner = createHerdrRunner({
      process: {
        ...base,
        isGroupAlive: () => alive,
        signalGroup: (_pid, signal) => {
          events.push(`signal:${signal}`);
          alive = false;
        },
        run: async (command, args, cwd) => {
          if (args[0] === 'tab' && args[1] === 'close') {
            events.push(`close:${args[2]}`);
          }
          return base.run(command, args, cwd);
        },
      },
      workspaces: { ensure: async () => 'ws-1', remove: async () => undefined },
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
      pane: { workspace: 'ws', tab: 'build', logsCommand: 'logs' },
    });

    const stopped = await runner.abort(handle);

    expect(stopped).toBe(true);
    expect(events).toEqual(['signal:SIGTERM', 'read']);
    expect(readFileSync(logPath, 'utf8')).toContain(
      'Resume with: agy --conversation=conv-stop-42',
    );

    const nextHandle = await runner.start({
      command: process.execPath,
      args: ['-e', 'process.exit(0)'],
      cwd: dir,
      env: {},
      logPath: join(dir, 'build', 'next.log'),
      pane: { workspace: 'ws', tab: 'build', logsCommand: 'logs' },
    });
    expect(events).toContain('close:tab-1');
    await runner.wait(nextHandle);
    await runner.abort(nextHandle);
  });

  it('preserves a prior non-empty log when post-stop pane read is empty, fails, or throws', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'herdr-preserve-log-'));
    const cases: Array<
      () => Promise<{ exitCode: number; stdout: string; stderr: string }>
    > = [
      async () => ({ exitCode: 0, stdout: '', stderr: '' }),
      async () => ({ exitCode: 0, stdout: '   \n\t  ', stderr: '' }),
      async () => ({ exitCode: 1, stdout: '', stderr: 'pane closed' }),
      async () => {
        throw new Error('herdr unavailable');
      },
    ];

    for (const [index, onRead] of cases.entries()) {
      let alive = true;
      const runner = createHerdrRunner({
        process: {
          ...fakeHerdr(
            [],
            (specPath) => {
              void runPaneSpec(specPath);
            },
            onRead,
          ),
          isGroupAlive: () => alive,
          signalGroup: () => {
            alive = false;
          },
        },
        workspaces: {
          ensure: async () => 'ws-1',
          remove: async () => undefined,
        },
        repoRoot: dir,
        execCommand: ['genba', '__exec'],
      });

      const logPath = join(dir, `build-${index}`, 'step.log');
      const handle = await runner.start({
        command: process.execPath,
        args: ['-e', 'setTimeout(() => process.exit(0), 200)'],
        cwd: dir,
        env: {},
        logPath,
        pane: { workspace: 'ws', tab: 'build', logsCommand: 'logs' },
      });
      writeFileSync(logPath, `prior-snapshot-${index}\n`);

      expect(await runner.abort(handle)).toBe(true);
      expect(readFileSync(logPath, 'utf8')).toBe(`prior-snapshot-${index}\n`);
    }
  });

  it('keeps the finished tab open until closeFinished is called and only closes it once', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'herdr-close-'));
    const closedTabs: string[] = [];
    const baseProcess = fakeHerdr([], (specPath) => {
      void runPaneSpec(specPath);
    });
    const runner = createHerdrRunner({
      process: {
        ...baseProcess,
        run: async (command, args, cwd) => {
          if (args[0] === 'tab' && args[1] === 'close') {
            closedTabs.push(args[2]!);
            return { exitCode: 0, stdout: '', stderr: '' };
          }
          return baseProcess.run(command, args, cwd);
        },
      },
      workspaces: { ensure: async () => 'ws-1', remove: async () => undefined },
      repoRoot: dir,
      execCommand: ['genba', '__exec'],
    });

    const handle = await runner.start({
      command: process.execPath,
      args: ['-e', 'process.exit(0)'],
      cwd: dir,
      env: {},
      logPath: join(dir, 'deliver', 'step.log'),
      pane: { workspace: 'ws', tab: 'deliver', logsCommand: 'logs' },
    });
    await runner.wait(handle);
    await runner.abort(handle);
    expect(closedTabs).toEqual([]);

    await runner.closeFinished?.();
    await runner.closeFinished?.();

    expect(closedTabs).toEqual(['tab-1']);
  });

  it('does not throw when closing the finished tab fails and clears it', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'herdr-close-fail-'));
    let closeAttempts = 0;
    const baseProcess = fakeHerdr([], (specPath) => {
      void runPaneSpec(specPath);
    });
    const runner = createHerdrRunner({
      process: {
        ...baseProcess,
        run: async (command, args, cwd) => {
          if (args[0] === 'tab' && args[1] === 'close') {
            closeAttempts += 1;
            throw new Error('herdr unreachable');
          }
          return baseProcess.run(command, args, cwd);
        },
      },
      workspaces: { ensure: async () => 'ws-1', remove: async () => undefined },
      repoRoot: dir,
      execCommand: ['genba', '__exec'],
    });

    const handle = await runner.start({
      command: process.execPath,
      args: ['-e', 'process.exit(0)'],
      cwd: dir,
      env: {},
      logPath: join(dir, 'deliver', 'step.log'),
      pane: { workspace: 'ws', tab: 'deliver', logsCommand: 'logs' },
    });
    await runner.wait(handle);
    await runner.abort(handle);

    await expect(runner.closeFinished?.()).resolves.toBeUndefined();
    await expect(runner.closeFinished?.()).resolves.toBeUndefined();
    expect(closeAttempts).toBe(1);
  });

  it('forwards closeFinished through the routing runner', async () => {
    const closeHeadless = vi.fn(async () => undefined);
    const closePane = vi.fn(async () => undefined);
    const headless: RunnerPort = {
      start: async () => ({ id: 'h-1' }),
      abort: async () => true,
      wait: async () => ({ exitCode: 0 }),
      closeFinished: closeHeadless,
    };
    const pane: RunnerPort = {
      start: async () => ({ id: 'p-1' }),
      abort: async () => true,
      wait: async () => ({ exitCode: 0 }),
      closeFinished: closePane,
    };
    const routed = createRoutingRunner(headless, pane);

    await routed.closeFinished?.();

    expect(closeHeadless).toHaveBeenCalledTimes(1);
    expect(closePane).toHaveBeenCalledTimes(1);
  });
});
