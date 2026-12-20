import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createGitAdapter, createRunnerCatalog } from '@repo/cell/probes';
import { createNodeFs } from '@repo/host/fs/node-fs';
import { createProcessAdapter } from '@repo/host/process/spawn';
import { DEFAULT_BUILTIN } from '@repo/line/manifest';
import { runDoctor } from '../cli/commands/doctor.ts';
import type { CliDeps } from '../cli/context.ts';

type Check = { name: string; level: string; detail: string };

const LINE = `name: standard
description: Build behind quality gate
operators:
  builder:
    profile: builder
    runner: claude
    model: haiku
    timeout: 60m
    permission: write
stations:
  - id: build
    kind: operator
    operator: builder
  - id: quality-gate
    kind: inspection
    timeout: 30m
    exec:
      - npm test
deliver:
  commit: build.commit
  report: build.report
`;

const tempDirs: string[] = [];

const repoWith = (config: Record<string, unknown>): string => {
  const repo = mkdtempSync(join(tmpdir(), 'genba-doctor-'));
  tempDirs.push(repo);
  execFileSync('git', ['init', '-b', 'main'], { cwd: repo, stdio: 'pipe' });
  for (const args of [
    ['config', 'user.name', 'genba test'],
    ['config', 'user.email', 'genba-test@example.invalid'],
    ['remote', 'add', 'origin', 'git@github.com:org/demo.git'],
  ]) {
    execFileSync('git', args, { cwd: repo, stdio: 'pipe' });
  }
  mkdirSync(join(repo, '.genba/lines'), { recursive: true });
  writeFileSync(
    join(repo, '.genba/config.json'),
    JSON.stringify({ project: 'demo', builtin: DEFAULT_BUILTIN, ...config }),
  );
  writeFileSync(join(repo, '.genba/lines/standard.yml'), LINE);
  return repo;
};

const depsOf = (repo: string, installed: string[]): CliDeps => {
  const processPort = createProcessAdapter();
  return {
    cwd: repo,
    port: 1,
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
        throw new Error('not used by doctor');
      },
      upsertAndonIssue: async () => {
        throw new Error('not used by doctor');
      },
      getPrStatus: async () => {
        throw new Error('not used by doctor');
      },
      getPrInfo: async () => {
        throw new Error('not used by doctor');
      },
      getPrChecks: async () => [],
    }),
    out: () => {},
    err: () => {},
  };
};

const doctorOf = async (
  deps: CliDeps,
): Promise<{ code: number; checks: Check[] }> => {
  const outputs: string[] = [];
  const code = await runDoctor(
    { ...deps, out: (text) => outputs.push(text) },
    { json: true },
  );
  return { code, checks: JSON.parse(outputs.join('\n')) as Check[] };
};

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('doctor checks the repo builtin roles', () => {
  it('fails when builtin.mechanic runs a CLI with no read mode', async () => {
    const repo = repoWith({
      builtin: {
        ...DEFAULT_BUILTIN,
        mechanic: {
          profile: 'mechanic',
          runner: 'opencode',
          timeout: '20m',
          permission: 'read',
        },
      },
    });

    const { code, checks } = await doctorOf(
      depsOf(repo, ['claude', 'opencode']),
    );

    expect(code).toBe(1);
    expect(
      checks.find((check) => check.name === 'runner opencode'),
    ).toMatchObject({
      level: 'fail',
      detail: expect.stringContaining('read-only'),
    });
  });

  it('passes the default builtin roles on claude', async () => {
    const repo = repoWith({});

    const { checks } = await doctorOf(depsOf(repo, ['claude']));

    expect(
      checks.find((check) => check.name === 'runner claude'),
    ).toMatchObject({ level: 'ok' });
    expect(
      checks.find((check) => check.name === 'lines and roles'),
    ).toMatchObject({ level: 'ok' });
  });

  it('validates lines that inherit repo-wide operators and checks builtin role runners', async () => {
    const repo = repoWith({
      builtin: {
        ...DEFAULT_BUILTIN,
        kaizen: {
          profile: 'kaizen',
          runner: 'codex',
          timeout: '30m',
          permission: 'write',
        },
      },
      operators: {
        builder: {
          profile: 'builder',
          runner: 'claude',
          timeout: '60m',
          permission: 'write',
        },
      },
    });
    writeFileSync(
      join(repo, '.genba/lines/standard.yml'),
      `name: standard
description: Inherit builder from config
stations:
  - id: build
    kind: operator
    operator: builder
  - id: quality-gate
    kind: inspection
    timeout: 30m
    exec:
      - npm test
deliver:
  commit: build.commit
  report: build.report
`,
    );

    const { code, checks } = await doctorOf(depsOf(repo, ['claude']));

    expect(code).toBe(1);
    expect(
      checks.find((check) => check.name === 'lines and roles'),
    ).toMatchObject({ level: 'ok' });
    expect(checks.find((check) => check.name === 'runner codex')).toMatchObject(
      { level: 'fail' },
    );
  });

  it('fails when defaults.line is missing from .genba/lines', async () => {
    const repo = repoWith({ defaults: { line: 'missing-line' } });

    const { code, checks } = await doctorOf(depsOf(repo, ['claude']));

    expect(code).toBe(1);
    expect(
      checks.find((check) => check.name === 'lines and roles'),
    ).toMatchObject({
      level: 'fail',
      detail: expect.stringContaining('default line "missing-line" is missing'),
    });
  });
});
