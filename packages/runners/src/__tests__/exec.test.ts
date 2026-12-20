import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRunnerCatalog } from '../catalog.ts';
import { exec } from '../exec.ts';
import type { RunnerPort, RunSpec } from '../runner.port.ts';
import type { RunnerAdapter } from '../runner.ts';

const tempDirs: string[] = [];

const makeTempDir = (prefix: string): string => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
};

const isAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

const stubBinaryAdapter = (
  script: string,
): {
  catalog: ReturnType<typeof createRunnerCatalog>;
  dir: string;
} => {
  const dir = makeTempDir('exec-bin-');
  const scriptPath = join(dir, 'stub.mjs');
  const binPath = join(dir, 'stub-agent');
  writeFileSync(scriptPath, script);
  writeFileSync(
    binPath,
    `#!/bin/sh\nexec "${process.execPath}" "${scriptPath}" "$@"\n`,
  );
  chmodSync(binPath, 0o755);
  const adapter: RunnerAdapter = {
    name: 'stub',
    binary: binPath,
    restrictsReadMode: false,
    authEnv: ['STUB_AUTH_*'],
    buildHeadlessCommand: (spec) => [binPath, spec.promptFile],
    parseOutput: (log) => {
      const line = log
        .split('\n')
        .find((entry) => entry.startsWith('{"session_id":'));
      if (line === undefined) return {};
      const parsed = JSON.parse(line) as {
        session_id: string;
        cost: number;
      };
      return {
        session: { id: parsed.session_id },
        costUsd: parsed.cost,
      };
    },
  };
  return {
    catalog: createRunnerCatalog(async () => true, undefined, [adapter]),
    dir,
  };
};

describe('exec', () => {
  afterEach(() => {
    vi.useRealTimers();
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
    }
  });

  it('filters env to allowlisted authEnv, inherit, and protectedPrefixes', async () => {
    let captured: RunSpec | undefined;
    const fakeHeadless: RunnerPort = {
      start: async (spec) => {
        captured = spec;
        writeFileSync(spec.logPath, 'ok\n');
        return { id: 'run-1' };
      },
      abort: async () => true,
      wait: async () => ({ exitCode: 0 }),
    };

    const result = await exec(
      {
        runner: 'opencode',
        promptFile: '.cell/prompt.md',
        cwd: tmpdir(),
        env: { EXPLICIT_VAR: 'yes' },
        inherit: ['ALLOWED_EXTRA'],
        protectedPrefixes: ['GENBA_', 'SECRET_'],
      },
      {
        headless: fakeHeadless,
        parentEnv: {
          PATH: '/usr/bin:/bin',
          GH_TOKEN: 'gh-leak',
          GENBA_TOKEN: 'genba-leak',
          SECRET_KEY: 'secret-leak',
          OPENCODE_API_KEY: 'oc-key',
          ALLOWED_EXTRA: 'extra-ok',
          SECRET_ALLOWED: 'blocked-by-prefix',
        },
      },
    );

    expect(result.exitCode).toBe(0);
    expect(result.timedOut).toBe(false);
    expect(result.output).toBe('ok\n');
    expect(captured?.env).toEqual({
      PATH: '/usr/bin:/bin',
      OPENCODE_API_KEY: 'oc-key',
      ALLOWED_EXTRA: 'extra-ok',
      EXPLICIT_VAR: 'yes',
    });
  });

  it('runs a stub binary and returns exitCode, parsed report, output, and logPath', async () => {
    const dir = makeTempDir('exec-log-');
    const logPath = join(dir, 'agent.log');
    const { catalog } = stubBinaryAdapter(
      `console.log(JSON.stringify({ session_id: 'ses_42', cost: 0.25 }));`,
    );

    const result = await exec(
      {
        runner: 'stub',
        promptFile: 'task.md',
        cwd: dir,
        logPath,
      },
      { catalog },
    );

    expect(result.exitCode).toBe(0);
    expect(result.timedOut).toBe(false);
    expect(result.logPath).toBe(logPath);
    expect(result.report).toEqual({
      session: { id: 'ses_42' },
      costUsd: 0.25,
    });
    expect(result.output).toContain('"ses_42"');
    expect(readFileSync(logPath, 'utf8')).toBe(result.output);
  });

  it('rejects unknown runner, unsupported mode, and interactive without herdr or pane', async () => {
    await expect(
      exec({ runner: 'nonexistent', promptFile: 'p.md', cwd: tmpdir() }),
    ).rejects.toThrow(/unknown runner/);

    await expect(
      exec({
        runner: 'codex',
        promptFile: 'p.md',
        cwd: tmpdir(),
        mode: 'interactive',
      }),
    ).rejects.toThrow(/does not support interactive mode/);

    await expect(
      exec({
        runner: 'claude',
        promptFile: 'p.md',
        cwd: tmpdir(),
        mode: 'interactive',
      }),
    ).rejects.toThrow(/requires a herdr runner/);

    const fakeHerdr: RunnerPort = {
      start: async () => ({ id: 'h-1' }),
      abort: async () => true,
      wait: async () => ({ exitCode: 0 }),
    };
    await expect(
      exec(
        {
          runner: 'claude',
          promptFile: 'p.md',
          cwd: tmpdir(),
          mode: 'interactive',
        },
        { herdr: fakeHerdr },
      ),
    ).rejects.toThrow(/requires a pane/);
  });

  it('routes interactive mode through herdr with pane', async () => {
    const start = vi.fn<RunnerPort['start']>(async (spec) => {
      writeFileSync(spec.logPath, 'interactive output\n');
      return { id: 'herdr-1' };
    });
    const abort = vi.fn<RunnerPort['abort']>(async () => true);
    const wait = vi.fn<RunnerPort['wait']>(async () => ({ exitCode: 0 }));
    const pane = { workspace: 'ws', tab: 'tab-1', logsCommand: 'tail -f' };

    const result = await exec(
      {
        runner: 'claude',
        promptFile: 'p.md',
        cwd: tmpdir(),
        mode: 'interactive',
        pane,
      },
      { herdr: { start, abort, wait } },
    );

    expect(result.exitCode).toBe(0);
    expect(result.output).toBe('interactive output\n');
    expect(start).toHaveBeenCalledTimes(1);
    expect(start.mock.calls[0]?.[0].pane).toEqual(pane);
    expect(abort).toHaveBeenCalled();
  });

  it('enforces timeoutMs and kills the entire process group', async () => {
    const dir = makeTempDir('exec-timeout-');
    const leaderPidFile = join(dir, 'leader.pid');
    const childPidFile = join(dir, 'child.pid');
    const { catalog } = stubBinaryAdapter(`
      import { spawn } from 'node:child_process';
      import { writeFileSync } from 'node:fs';
      writeFileSync(${JSON.stringify(leaderPidFile)}, String(process.pid));
      const child = spawn(${JSON.stringify(process.execPath)}, ['-e', 'setInterval(() => {}, 1000)'], {
        stdio: 'ignore',
      });
      writeFileSync(${JSON.stringify(childPidFile)}, String(child.pid));
      setInterval(() => {}, 1000);
    `);

    const result = await exec(
      {
        runner: 'stub',
        promptFile: 'p.md',
        cwd: dir,
        timeoutMs: 2000,
      },
      { catalog },
    );

    expect(result.timedOut).toBe(true);
    expect(result.logPath).toBeUndefined();
    const leaderPid = Number(readFileSync(leaderPidFile, 'utf8'));
    const childPid = Number(readFileSync(childPidFile, 'utf8'));
    expect(isAlive(leaderPid)).toBe(false);
    await vi.waitFor(() => expect(isAlive(childPid)).toBe(false));
    expect(existsSync(join(dir, 'run.log'))).toBe(false);
  });
});
