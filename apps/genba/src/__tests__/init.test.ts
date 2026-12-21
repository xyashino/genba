import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createGitAdapter, createRunnerCatalog } from '@repo/cell/probes';
import { createNodeFs } from '@repo/host/fs/node-fs';
import { createProcessAdapter } from '@repo/host/process/spawn';
import { runInit } from '../cli/commands/init.ts';
import type { CliDeps } from '../cli/context.ts';

const tempDirs: string[] = [];

const gitRepo = (): string => {
  const repo = mkdtempSync(join(tmpdir(), 'genba-init-'));
  tempDirs.push(repo);
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: repo, stdio: 'pipe' });
  git('init', '-b', 'main');
  git('config', 'user.name', 'genba test');
  git('config', 'user.email', 'genba-test@example.invalid');
  git('remote', 'add', 'origin', 'git@github.com:org/demo.git');
  return repo;
};

const depsOf = (repo: string, installed: string[], hasHc = false): CliDeps => {
  const baseProcess = createProcessAdapter();
  const processPort = {
    ...baseProcess,
    run: async (
      command: string,
      args: readonly string[],
      cwd: string,
      env?: Readonly<Record<string, string>>,
    ) =>
      command === 'hc'
        ? {
            exitCode: hasHc ? 0 : 127,
            stdout: hasHc ? 'hc 0.1.0\n' : '',
            stderr: hasHc ? '' : 'not found',
          }
        : baseProcess.run(command, args, cwd, env),
  };
  return {
    cwd: repo,
    port: 7072,
    selfCommand: ['genba'],
    buildCommit: null,
    sourceDir: null,
    binaryPath: process.execPath,
    fs: createNodeFs(),
    readTextIfPresent: () => undefined,
    git: createGitAdapter(processPort),
    process: processPort,
    catalog: createRunnerCatalog(async (binary) => installed.includes(binary)),
    forgeOf: () => ({
      checkAuth: async () => true,
      publishPr: async () => {
        throw new Error('not used by init');
      },
      upsertAndonIssue: async () => {
        throw new Error('not used by init');
      },
      getPrStatus: async () => {
        throw new Error('not used by init');
      },
      getPrInfo: async () => {
        throw new Error('not used by init');
      },
      getPrChecks: async () => [],
    }),
    out: () => {},
    err: () => {},
  };
};

const initRepo = async (installed: string[], hasHc = false) => {
  const repo = gitRepo();
  await runInit(depsOf(repo, installed, hasHc), { force: false });
  const config = JSON.parse(
    readFileSync(join(repo, '.genba/config.json'), 'utf8'),
  ) as {
    configVersion: number;
    herdr: string;
    mechanic: Record<string, unknown>;
    operators: Record<string, Record<string, unknown>>;
  };
  return {
    repo,
    configVersion: config.configVersion,
    herdr: config.herdr,
    mechanic: config.mechanic,
    operators: config.operators,
  };
};

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('init mechanic and operators', () => {
  it('writes mechanic and repo-wide operators with claude models into the repo config', async () => {
    const { configVersion, mechanic, operators } = await initRepo(['claude']);

    expect(configVersion).toBe(1);
    expect(mechanic).toEqual({
      profile: 'mechanic',
      runner: 'claude',
      model: 'sonnet',
      timeout: '20m',
      permission: 'read',
    });
    expect(Object.keys(operators).sort()).toEqual([
      'builder',
      'doctor',
      'kaizen',
      'planner',
      'rebaser',
    ]);
    expect(operators['kaizen']).toEqual({
      profile: 'kaizen',
      runner: 'claude',
      model: 'sonnet',
      timeout: '30m',
      permission: 'write',
    });
  });

  it('drops models for another runner and keeps mechanic and operators out of the lines', async () => {
    const { repo, mechanic, operators } = await initRepo(['codex']);

    expect(mechanic).toMatchObject({ runner: 'codex', permission: 'read' });
    expect(mechanic).not.toHaveProperty('model');
    for (const operator of Object.values(operators)) {
      expect(operator).toMatchObject({ runner: 'codex' });
      expect(operator).not.toHaveProperty('model');
    }
    const standard = readFileSync(
      join(repo, '.genba/lines/standard.yml'),
      'utf8',
    );
    expect(standard).not.toContain('mechanic:');
    expect(standard).not.toContain('operators:');
    const rebase = readFileSync(join(repo, '.genba/lines/rebase.yml'), 'utf8');
    expect(rebase).toContain('to: branch');
  });

  it('always sets herdr to core regardless of hc installation', async () => {
    const withHc = await initRepo(['claude'], true);
    const withoutHc = await initRepo(['claude'], false);

    expect(withHc.herdr).toBe('core');
    expect(withoutHc.herdr).toBe('core');
  });
});
