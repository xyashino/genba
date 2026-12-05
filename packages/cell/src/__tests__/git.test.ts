import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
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

describe('git adapter', () => {
  const port = createGitAdapter(createProcessAdapter());
  let root: string;
  let repo: string;
  let worktreeAt: (name: string) => string;

  beforeEach(() => {
    root = tempDir('git');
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

  it('stacks a child branch on its parent work', async () => {
    await port.worktreeAdd(repo, worktreeAt('a'), 'genba/a', 'main');
    writeFile(join(worktreeAt('a'), 'a.txt'), 'a\n');
    await port.commit(worktreeAt('a'), ['.'], 'feat(test): add a');

    await port.worktreeAdd(repo, worktreeAt('b'), 'genba/b', 'genba/a');

    expect(existsSync(join(worktreeAt('b'), 'a.txt'))).toBe(true);
  });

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

  it('reports the origin url of the repo', async () => {
    const origin = withOrigin();

    expect(await port.remoteUrl(repo)).toBe(origin);
  });

  it('leaves an untracked file alone', async () => {
    writeFile(join(repo, 'orders/b.md'), 'b\n');

    const removed = await port.removeTracked(
      repo,
      'orders/b.md',
      'chore(orders): remove b',
    );

    expect(removed).toBe(false);
    expect(existsSync(join(repo, 'orders/b.md'))).toBe(true);
    expect(git(repo, 'log', '-1', '--format=%s')).toBe(
      'chore(test): add README.md',
    );
  });

  // Built at runtime so the repo's own scans never see a whole token in source.
  const fakeToken = 'ghp_' + 'c'.repeat(36);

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

  it('removes a worktree and its branch, even if half deleted', async () => {
    await port.worktreeAdd(repo, worktreeAt('a'), 'genba/a', 'main');
    rmSync(join(worktreeAt('a'), '.git'));

    await port.worktreeRemove(repo, worktreeAt('a'));
    await port.deleteBranch(repo, 'genba/a');
    await port.deleteBranch(repo, 'genba/a');

    expect(existsSync(worktreeAt('a'))).toBe(false);
    expect(git(repo, 'branch', '--list', 'genba/a')).toBe('');
  });
});
