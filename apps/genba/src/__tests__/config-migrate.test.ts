import { execFileSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createGitAdapter } from '@repo/cell/probes';
import { createNodeFs } from '@repo/host/fs/node-fs';
import { createProcessAdapter } from '@repo/host/process/spawn';
import { DEFAULT_BUILTIN } from '@repo/line/manifest';
import { runConfigMigrate } from '../cli/commands/config.ts';
import type { CliDeps } from '../cli/context.ts';
import { EXIT } from '../domain/exit-codes.ts';

const tempDirs: string[] = [];

const createRepo = (config: Record<string, unknown>): string => {
  const repo = mkdtempSync(join(tmpdir(), 'genba-migrate-'));
  tempDirs.push(repo);
  execFileSync('git', ['init', '-b', 'main'], { cwd: repo, stdio: 'pipe' });
  mkdirSync(join(repo, '.genba'), { recursive: true });
  writeFileSync(
    join(repo, '.genba/config.json'),
    `${JSON.stringify(config, null, 2)}\n`,
  );
  return repo;
};

const depsOf = (
  repo: string,
  out: string[],
  overrides: Partial<CliDeps> = {},
): CliDeps => {
  const processes = createProcessAdapter();
  return {
    cwd: repo,
    port: 7072,
    selfCommand: ['genba'],
    version: '0.1.0',
    buildCommit: null,
    sourceDir: null,
    binaryPath: process.execPath,
    fs: createNodeFs(),
    readTextIfPresent: () => undefined,
    git: createGitAdapter(processes),
    process: processes,
    catalog: {} as CliDeps['catalog'],
    forgeOf: () => {
      throw new Error('unused');
    },
    out: (text) => out.push(text),
    err: () => undefined,
    ...overrides,
  };
};

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('config migrate', () => {
  it('previews legacy 0 -> 1 migration without modifying the file on --dry-run', async () => {
    const repo = createRepo({
      project: 'demo',
      builtin: DEFAULT_BUILTIN,
      memory: './docs/mem/',
    });
    const configPath = join(repo, '.genba/config.json');
    const before = readFileSync(configPath, 'utf8');
    const out: string[] = [];

    const code = await runConfigMigrate(depsOf(repo, out), {
      dryRun: true,
      json: true,
    });

    expect(code).toBe(EXIT.ok);
    expect(JSON.parse(out[0] ?? '{}')).toEqual({
      path: '.genba/config.json',
      fromVersion: 0,
      toVersion: 1,
      changed: true,
      dryRun: true,
    });
    expect(readFileSync(configPath, 'utf8')).toBe(before);
  });

  it('migrates legacy config in place and is idempotent on repeat runs', async () => {
    const repo = createRepo({
      project: 'demo',
      builtin: DEFAULT_BUILTIN,
      memory: './docs/mem/',
    });
    const configPath = join(repo, '.genba/config.json');
    const firstOut: string[] = [];
    const secondOut: string[] = [];

    const firstCode = await runConfigMigrate(depsOf(repo, firstOut), {
      dryRun: false,
      json: false,
    });
    const written = JSON.parse(readFileSync(configPath, 'utf8')) as Record<
      string,
      unknown
    >;
    const secondCode = await runConfigMigrate(depsOf(repo, secondOut), {
      dryRun: false,
      json: true,
    });

    expect(firstCode).toBe(EXIT.ok);
    expect(firstOut).toEqual([
      'migrated .genba/config.json from configVersion 0 to 1',
    ]);
    expect(written).toEqual({
      project: 'demo',
      builtin: DEFAULT_BUILTIN,
      configVersion: 1,
      memory: { enabled: true, dir: './docs/mem/', autoUpdate: false },
    });
    expect(secondCode).toBe(EXIT.ok);
    expect(JSON.parse(secondOut[0] ?? '{}')).toEqual({
      path: '.genba/config.json',
      fromVersion: 1,
      toVersion: 1,
      changed: false,
      dryRun: false,
    });
  });

  it('fails clearly when configVersion is newer than the CLI supports', async () => {
    const repo = createRepo({ project: 'demo', configVersion: 99 });

    await expect(
      runConfigMigrate(depsOf(repo, []), { dryRun: false, json: false }),
    ).rejects.toThrow(
      'configVersion 99 requires a newer genba CLI; run `genba update`',
    );
  });
});
