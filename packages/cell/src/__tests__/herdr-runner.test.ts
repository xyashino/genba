import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createHerdrRunner } from '../adapters/runners/herdr.ts';
import { createProcessAdapter } from '@repo/host/process/spawn';
import type { ProcessPort } from '@repo/host/ports/process.port';

const PRINT_ENV = 'process.stdout.write(JSON.stringify(process.env));';
const PANE_PID = '4242';

const fakeHerdr = (launchers: string[]): ProcessPort => ({
  ...createProcessAdapter(),
  run: async (_command, args) => {
    const reply = (stdout: string) => ({ exitCode: 0, stdout, stderr: '' });
    if (args[1] === 'create') {
      return reply('{"tab_id":"tab-1","pane_id":"pane-1"}');
    }
    if (args[1] === 'run') {
      const launcher = args[3]!.replace(/^bash '(.*)'$/, '$1');
      launchers.push(launcher);
      writeFileSync(`${launcher}.pid`, PANE_PID);
      return reply('');
    }
    return reply('');
  },
});

describe('herdr runner', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('runs the agent in its pane without the forge token', async () => {
    vi.stubEnv('GITHUB_TOKEN', 'fake-github-token');
    const dir = mkdtempSync(join(tmpdir(), 'herdr-'));
    const launchers: string[] = [];
    const runner = createHerdrRunner({
      process: fakeHerdr(launchers),
      workspaces: { ensure: async () => 'ws-1', remove: async () => undefined },
      repoRoot: dir,
    });
    const handle = await runner.start({
      command: process.execPath,
      args: ['-e', PRINT_ENV],
      cwd: dir,
      env: { FAKE_RUN_VAR: 'set' },
      logPath: join(dir, 'build', 'step.log'),
      pane: { workspace: 'ws', tab: 'build', logsCommand: 'logs' },
    });

    const printed = JSON.parse(
      execFileSync('bash', [launchers[0]!], { encoding: 'utf8' }),
    ) as Record<string, string>;
    await runner.abort(handle);

    expect(printed).not.toHaveProperty('GITHUB_TOKEN');
    expect(printed).toHaveProperty('PATH');
    expect(printed['FAKE_RUN_VAR']).toBe('set');
  });

  it('rejects herdr on win32 with guidance to use headless mode', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'herdr-win-'));
    const runner = createHerdrRunner({
      process: fakeHerdr([]),
      workspaces: { ensure: async () => 'ws-1', remove: async () => undefined },
      repoRoot: dir,
      platform: 'win32',
    });

    await expect(
      runner.start({
        command: process.execPath,
        args: ['-e', PRINT_ENV],
        cwd: dir,
        env: {},
        logPath: join(dir, 'build', 'step.log'),
        pane: { workspace: 'ws', tab: 'build', logsCommand: 'logs' },
      }),
    ).rejects.toThrow(/Windows.*headless/i);
  });
});
