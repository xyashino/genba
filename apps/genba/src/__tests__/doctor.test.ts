import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { tempDir } from '@repo/cell/__tests__/support/stub-bin';

const ENTRY = fileURLToPath(new URL('../bin.ts', import.meta.url));
const BUILD_MS = 60_000;

const work = tempDir('doctor');
const repo = join(work, 'genba');
const binary = join(work, 'genba-bin');

const git = (...args: string[]): string =>
  execFileSync('git', args, { cwd: repo, stdio: 'pipe' }).toString().trim();

const commit = (path: string): void => {
  mkdirSync(join(repo, path, '..'), { recursive: true });
  writeFileSync(join(repo, path), `${path}\n`);
  git('add', '--all');
  git('commit', '-m', path);
};

const binaryCheck = () => {
  const { stdout } = spawnSync(binary, ['doctor', '--json'], {
    cwd: repo,
    env: { ...process.env, GENBA_PORT: '1' },
  });
  return (
    JSON.parse(stdout.toString()) as {
      name: string;
      level: string;
      detail: string;
    }[]
  ).find((check) => check.name === 'binary');
};

describe('doctor in the genba repo', () => {
  beforeAll(() => {
    mkdirSync(repo);
    git('init', '-b', 'main');
    git('config', 'user.name', 'genba test');
    git('config', 'user.email', 'genba-test@example.invalid');
    commit('apps/genba/src/bin.ts');
    execFileSync(process.execPath, [
      ...['build', '--compile', '--define'],
      `GENBA_BUILD_COMMIT="${git('rev-parse', 'HEAD')}"`,
      ...[ENTRY, '--outfile', binary],
    ]);
  }, BUILD_MS);

  it('accepts a binary when only docs and tests changed since its build', () => {
    commit('docs/notes.md');
    commit('packages/line/src/__tests__/line.test.ts');

    const check = binaryCheck();

    expect(check?.level).toBe('ok');
  });

  it('warns that the binary is stale once its sources change', () => {
    commit('packages/line/src/line.ts');

    const check = binaryCheck();

    expect(check).toMatchObject({
      level: 'warn',
      detail: expect.stringContaining('bun run build'),
    });
  });
});
