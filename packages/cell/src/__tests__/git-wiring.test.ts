import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { createGitAdapter } from '../probes.ts';
import { createProcessAdapter } from '@repo/host/process/spawn';
import { tempDir } from './support/stub-bin.ts';

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();

const writeFile = (path: string, text: string): void => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
};

const identify = (repo: string): void => {
  git(repo, 'config', 'user.name', 'Genba Test');
  git(repo, 'config', 'user.email', 'genba-test@example.invalid');
};

const commitFile = (repo: string, file: string): string => {
  writeFile(join(repo, file), `${file}\n`);
  git(repo, 'add', '--', file);
  git(repo, 'commit', '-m', `chore(test): add ${file}`);
  return git(repo, 'rev-parse', 'HEAD');
};

describe('cell git wiring', () => {
  const port = createGitAdapter(createProcessAdapter());
  const fakeToken = 'ghp_' + 'c'.repeat(36);
  let root: string;
  let repo: string;
  let worktreeAt: (name: string) => string;

  beforeEach(() => {
    root = tempDir('git-wiring');
    repo = join(root, 'repo');
    git(root, 'init', '-b', 'main', repo);
    identify(repo);
    commitFile(repo, 'README.md');
    worktreeAt = (name) => join(repo, '.worktrees', name);
  });

  const withOrigin = (): string => {
    const origin = join(root, 'origin.git');
    git(root, 'init', '--bare', '-b', 'main', origin);
    git(repo, 'remote', 'add', 'origin', origin);
    git(repo, 'push', '-u', 'origin', 'main');
    return origin;
  };

  it('stacks on a parent that only exists on origin', async () => {
    withOrigin();
    git(repo, 'checkout', '-b', 'genba/parent');
    const parentSha = commitFile(repo, 'parent.txt');
    git(repo, 'push', 'origin', 'genba/parent');
    git(repo, 'checkout', 'main');
    git(repo, 'branch', '-D', 'genba/parent');

    await port.worktreeAdd(repo, worktreeAt('c'), 'genba/c', 'genba/parent');

    expect(await port.headSha(worktreeAt('c'))).toBe(parentSha);
  });

  it('adds no worktree when origin cannot be fetched', async () => {
    git(repo, 'remote', 'add', 'origin', join(root, 'gone.git'));

    const attempt = port.worktreeAdd(repo, worktreeAt('a'), 'genba/a', 'main');

    await expect(attempt).rejects.toThrow('git fetch origin failed');
    expect(existsSync(worktreeAt('a'))).toBe(false);
  });

  it('keeps a secret that a later commit removed', async () => {
    const base = await port.headSha(repo);
    writeFile(join(repo, 'key.txt'), `${fakeToken}\n`);
    git(repo, 'add', '--', 'key.txt');
    git(repo, 'commit', '-m', 'feat(test): add key');
    git(repo, 'rm', '-q', 'key.txt');
    git(repo, 'commit', '-m', 'chore(test): remove key');

    const records = await port.commitsSince(repo, base);

    expect(records.map((record) => record.added)).toEqual([
      [{ path: 'key.txt', line: 1, text: fakeToken }],
      [],
    ]);
  });

  it('keeps the secret a merge commit brings in', async () => {
    const base = await port.headSha(repo);
    git(repo, 'checkout', '-b', 'feature');
    writeFile(join(repo, 'merged.txt'), `${fakeToken}\n`);
    git(repo, 'add', '--', 'merged.txt');
    git(repo, 'commit', '-m', 'feat(test): add merged file');
    git(repo, 'checkout', 'main');
    git(repo, 'merge', '--no-ff', '-m', 'merge feature', 'feature');

    const records = await port.commitsSince(repo, base);

    expect(records.at(-1)?.message).toBe('merge feature');
    expect(records.flatMap((record) => record.added)).toContainEqual({
      path: 'merged.txt',
      line: 1,
      text: fakeToken,
    });
  });
});
