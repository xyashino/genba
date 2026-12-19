import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createNodeFs } from '@repo/host/fs/node-fs';
import { createProcessAdapter } from '@repo/host/process/spawn';
import { createGitClient } from '../git.ts';
import { removeTempDirs, tempDir } from './support/fakes.ts';

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();

const writeFile = (path: string, text: string): void => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
};

const commitFile = (repo: string, file: string): string => {
  writeFile(join(repo, file), `${file}\n`);
  git(repo, 'add', '--', file);
  git(repo, 'commit', '-m', `chore(test): add ${file}`);
  return git(repo, 'rev-parse', 'HEAD');
};

describe('git client', () => {
  const client = createGitClient(createProcessAdapter(), createNodeFs());
  let root: string;
  let repo: string;
  let worktreeAt: (name: string) => string;

  beforeEach(() => {
    root = tempDir();
    repo = join(root, 'repo');
    git(root, 'init', '-b', 'main', repo);
    git(repo, 'config', 'user.name', 'Forge Test');
    git(repo, 'config', 'user.email', 'forge-test@example.invalid');
    commitFile(repo, 'README.md');
    worktreeAt = (name) => join(root, 'worktrees', name);
  });

  afterEach(() => {
    removeTempDirs();
  });

  const withOrigin = (): string => {
    const origin = join(root, 'origin.git');
    git(root, 'init', '--bare', '-b', 'main', origin);
    git(repo, 'remote', 'add', 'origin', origin);
    git(repo, 'push', '-u', 'origin', 'main');
    return origin;
  };

  it('reports the branch, a clean tree and the head of a fresh repo', async () => {
    expect(await client.currentBranch(repo)).toBe('main');
    expect(await client.isClean(repo)).toBe(true);
    expect(await client.headSha(repo)).toBe(git(repo, 'rev-parse', 'HEAD'));
  });

  it('shows a dirty tree in status once a file changes', async () => {
    writeFile(join(repo, 'notes.txt'), 'draft\n');

    expect(await client.isClean(repo)).toBe(false);
    expect(await client.status(repo)).toContain('notes.txt');
  });

  it('knows which commits exist and whether a remote is configured', async () => {
    const head = await client.headSha(repo);

    expect(await client.hasCommit(repo, head)).toBe(true);
    expect(await client.hasCommit(repo, '0'.repeat(40))).toBe(false);
    expect(await client.remoteUrl(repo)).toBeNull();
  });

  it('finds the author identity git is configured with', async () => {
    expect(await client.hasAuthorIdentity(repo)).toBe(true);
  });

  it('commits only the named paths', async () => {
    writeFile(join(repo, 'a.txt'), 'a\n');
    writeFile(join(repo, 'b.txt'), 'b\n');

    await client.commit(repo, ['a.txt'], 'feat(test): add a');

    expect(git(repo, 'show', '--name-only', '--format=', 'HEAD')).toBe('a.txt');
    expect(await client.isClean(repo)).toBe(false);
  });

  it('stages everything with commitAll and amends the last commit on request', async () => {
    writeFile(join(repo, 'a.txt'), 'a\n');
    await client.commitAll(repo, 'feat(test): add a');
    const first = await client.headSha(repo);
    writeFile(join(repo, 'b.txt'), 'b\n');

    await client.commitAll(repo, 'feat(test): add a and b', { amend: true });

    expect(await client.headSha(repo)).not.toBe(first);
    expect(git(repo, 'show', '--name-only', '--format=', 'HEAD')).toContain(
      'b.txt',
    );
    expect(git(repo, 'log', '--oneline').split('\n')).toHaveLength(2);
  });

  it('records an empty commit when asked to allow one', async () => {
    await client.commitAll(repo, 'chore(test): empty', { allowEmpty: true });

    expect(git(repo, 'log', '-1', '--format=%s')).toBe('chore(test): empty');
  });

  it('adds a worktree on a new branch and removes it again', async () => {
    await client.worktreeAdd(repo, worktreeAt('a'), 'feature/a', 'main');
    expect(await client.currentBranch(worktreeAt('a'))).toBe('feature/a');

    await client.worktreeRemove(repo, worktreeAt('a'));

    expect(git(repo, 'worktree', 'list')).not.toContain('feature/a');
  });

  it('attaches an existing branch to a new worktree', async () => {
    git(repo, 'branch', 'feature/existing');

    await client.worktreeAttach(
      repo,
      worktreeAt('existing'),
      'feature/existing',
    );

    expect(await client.currentBranch(worktreeAt('existing'))).toBe(
      'feature/existing',
    );
  });

  it('removes a worktree whose directory was deleted by hand', async () => {
    await client.worktreeAdd(repo, worktreeAt('gone'), 'feature/gone', 'main');
    rmSync(worktreeAt('gone'), { recursive: true, force: true });

    await client.worktreeRemove(repo, worktreeAt('gone'));

    expect(git(repo, 'worktree', 'list')).not.toContain('feature/gone');
  });

  it('deletes a branch and ignores one that does not exist', async () => {
    git(repo, 'branch', 'feature/old');

    await client.deleteBranch(repo, 'feature/old');
    await client.deleteBranch(repo, 'feature/old');

    expect(await client.branchHead(repo, 'feature/old')).toBeNull();
  });

  it('excludes a pattern once however often it is asked', async () => {
    await client.excludeLocally(repo, '.cell/');
    await client.excludeLocally(repo, '.cell/');

    const exclude = readFileSync(join(repo, '.git', 'info', 'exclude'), 'utf8');
    expect(
      exclude.split('\n').filter((line) => line === '.cell/'),
    ).toHaveLength(1);
  });

  it('keeps an excluded pattern out of the status', async () => {
    await client.excludeLocally(repo, '.cell/');
    writeFile(join(repo, '.cell', 'state.json'), '{}\n');

    expect(await client.isClean(repo)).toBe(true);
  });

  it('pushes a new branch to origin and sets its upstream', async () => {
    const origin = withOrigin();
    await client.worktreeAdd(repo, worktreeAt('p'), 'feature/p', 'main');
    writeFile(join(worktreeAt('p'), 'p.txt'), 'p\n');
    await client.commit(worktreeAt('p'), ['p.txt'], 'feat(test): add p');

    await client.push(worktreeAt('p'), 'feature/p');

    expect(git(origin, 'branch', '--list', 'feature/p')).toContain('feature/p');
  });

  it('finds a branch once it is pushed to origin', async () => {
    withOrigin();
    await client.worktreeAdd(repo, worktreeAt('h'), 'feature/h', 'main');
    commitFile(worktreeAt('h'), 'h.txt');
    await client.push(worktreeAt('h'), 'feature/h');

    expect(await client.hasRemoteBranch(repo, 'feature/h')).toBe(true);
  });

  it('does not find a branch that origin does not have', async () => {
    withOrigin();

    expect(await client.hasRemoteBranch(repo, 'feature/missing')).toBe(false);
  });

  it('does not find any remote branch when no remote is configured', async () => {
    expect(await client.hasRemoteBranch(repo, 'main')).toBe(false);
  });

  it('overwrites a remote branch only while it still points at the replaced commit', async () => {
    const origin = withOrigin();
    await client.worktreeAdd(repo, worktreeAt('r'), 'feature/r', 'main');
    const work = worktreeAt('r');
    const replaced = commitFile(work, 'first.txt');
    await client.push(work, 'feature/r');
    git(work, 'reset', '--hard', 'HEAD~1');
    commitFile(work, 'second.txt');

    await client.push(work, 'feature/r', replaced);

    expect(git(origin, 'rev-parse', 'refs/heads/feature/r')).toBe(
      git(work, 'rev-parse', 'HEAD'),
    );
  });

  it('refuses to overwrite a remote branch that moved on without a lease match', async () => {
    withOrigin();
    await client.worktreeAdd(repo, worktreeAt('m'), 'feature/m', 'main');
    const work = worktreeAt('m');
    commitFile(work, 'mine.txt');
    await client.push(work, 'feature/m');
    git(work, 'reset', '--hard', 'HEAD~1');
    commitFile(work, 'rewritten.txt');

    await expect(
      client.push(work, 'feature/m', 'f'.repeat(40)),
    ).rejects.toThrow(/git push failed/);
  });

  it('lists changed and untracked paths since a commit', async () => {
    const base = await client.headSha(repo);
    commitFile(repo, 'committed.txt');
    writeFile(join(repo, 'README.md'), 'changed\n');
    writeFile(join(repo, 'loose.txt'), 'new\n');

    expect(await client.changedPaths(repo, base)).toEqual([
      'README.md',
      'committed.txt',
      'loose.txt',
    ]);
  });

  it('lists only files added under a directory since a commit', async () => {
    const base = await client.headSha(repo);
    writeFile(join(repo, 'docs', 'new.md'), 'new\n');
    writeFile(join(repo, 'src', 'other.ts'), 'x\n');
    await client.commitAll(repo, 'docs(test): add notes');

    expect(await client.addedPaths(repo, base, 'docs')).toEqual([
      'docs/new.md',
    ]);
  });

  it('counts commits and lists each with its paths and added lines', async () => {
    const base = await client.headSha(repo);
    writeFile(join(repo, 'a.txt'), 'one\ntwo\n');
    await client.commitAll(repo, 'feat(test): add a');
    writeFile(join(repo, 'a.txt'), 'one\ntwo\nthree\n');
    await client.commitAll(repo, 'feat(test): extend a');

    expect(await client.commitCountSince(repo, base)).toBe(2);
    const commits = await client.commitsSince(repo, base);
    expect(commits.map((commit) => commit.message)).toEqual([
      'feat(test): add a',
      'feat(test): extend a',
    ]);
    expect(commits[0]!.paths).toEqual(['a.txt']);
    expect(commits[0]!.added).toEqual([
      { path: 'a.txt', line: 1, text: 'one' },
      { path: 'a.txt', line: 2, text: 'two' },
    ]);
    expect(commits[1]!.added).toEqual([
      { path: 'a.txt', line: 3, text: 'three' },
    ]);
  });

  it('returns the diff text between a commit and HEAD', async () => {
    const base = await client.headSha(repo);
    commitFile(repo, 'diffed.txt');

    expect(await client.diffSince(repo, base)).toContain('+diffed.txt');
  });

  it('uses the origin branch as base when origin has it, else the local branch', async () => {
    expect(await client.baseRef(repo, 'main')).toBe('main');

    withOrigin();

    expect(await client.baseRef(repo, 'main')).toBe('origin/main');
  });

  it('finds the merge base of HEAD and a ref', async () => {
    const base = await client.headSha(repo);
    git(repo, 'branch', 'side');
    commitFile(repo, 'main-only.txt');

    expect(await client.mergeBase(repo, 'side')).toBe(base);
  });

  it('removes a tracked file with a commit and reports an untracked one as absent', async () => {
    expect(
      await client.removeTracked(repo, 'README.md', 'chore(test): drop readme'),
    ).toBe(true);
    expect(
      await client.removeTracked(repo, 'ghost.txt', 'chore(test): drop ghost'),
    ).toBe(false);

    expect(git(repo, 'ls-files')).toBe('');
  });

  it('discards tracked and untracked changes but keeps ignored files', async () => {
    writeFile(join(repo, '.gitignore'), '.cell/\n');
    await client.commitAll(repo, 'chore(test): ignore cell');
    writeFile(join(repo, 'README.md'), 'dirty\n');
    writeFile(join(repo, 'scratch.txt'), 'x\n');
    writeFile(join(repo, '.cell', 'keep.json'), '{}\n');

    await client.discardChanges(repo);

    expect(await client.isClean(repo)).toBe(true);
    expect(readFileSync(join(repo, '.cell', 'keep.json'), 'utf8')).toBe('{}\n');
  });

  it('moves the branch back with resetHard', async () => {
    const base = await client.headSha(repo);
    commitFile(repo, 'later.txt');

    await client.resetHard(repo, base);

    expect(await client.headSha(repo)).toBe(base);
  });

  it('rejects with git stderr when a command fails', async () => {
    await expect(
      client.worktreeAdd(
        repo,
        worktreeAt('dup'),
        'feature/dup',
        'no-such-base',
      ),
    ).rejects.toThrow(/git worktree failed: .+/);
  });

  it('fetches a specific ref from origin and throws when missing', async () => {
    const origin = withOrigin();
    const clone = join(root, 'clone');
    git(root, 'clone', origin, clone);
    git(repo, 'checkout', '-b', 'feat/remote');
    const remoteSha = commitFile(repo, 'remote.txt');
    git(repo, 'push', 'origin', 'feat/remote');

    await client.fetch(clone, 'feat/remote');

    expect(git(clone, 'rev-parse', 'FETCH_HEAD')).toBe(remoteSha);
    await expect(client.fetch(clone, 'no-such-branch')).rejects.toThrow(
      /git fetch failed:/,
    );
  });

  it('counts ahead and behind commits between base and head', async () => {
    git(repo, 'checkout', '-b', 'feat/diverge');
    commitFile(repo, 'f1.txt');
    commitFile(repo, 'f2.txt');
    git(repo, 'checkout', 'main');
    commitFile(repo, 'm1.txt');

    expect(await client.aheadBehind(repo, 'main', 'feat/diverge')).toEqual({
      ahead: 2,
      behind: 1,
    });
    expect(await client.aheadBehind(repo, 'main', 'main')).toEqual({
      ahead: 0,
      behind: 0,
    });
  });

  it('rebases cleanly onto a newer base in a worktree', async () => {
    const wt = worktreeAt('clean-rebase');
    await client.worktreeAdd(repo, wt, 'feat/clean', 'main');
    commitFile(wt, 'feat.txt');
    const newMain = commitFile(repo, 'main-next.txt');

    expect(await client.rebase(wt, 'main')).toBe('clean');
    expect(await client.isRebaseInProgress(wt)).toBe(false);
    expect(await client.mergeBase(wt, 'main')).toBe(newMain);
  });

  it('reports conflict, tracks in-progress state, and aborts rebase in a worktree', async () => {
    const wt = worktreeAt('conflict-rebase');
    await client.worktreeAdd(repo, wt, 'feat/conflict', 'main');
    writeFile(join(wt, 'README.md'), 'feature version\n');
    await client.commitAll(wt, 'feat(test): edit readme');
    const featHead = await client.headSha(wt);

    writeFile(join(repo, 'README.md'), 'main version\n');
    await client.commitAll(repo, 'chore(test): edit readme on main');

    expect(await client.isRebaseInProgress(wt)).toBe(false);
    expect(await client.rebase(wt, 'main')).toBe('conflict');
    expect(await client.isRebaseInProgress(wt)).toBe(true);

    await client.rebaseAbort(wt);

    expect(await client.isRebaseInProgress(wt)).toBe(false);
    expect(await client.headSha(wt)).toBe(featHead);
  });

  it('throws when rebase fails for a non-conflict reason', async () => {
    await expect(client.rebase(repo, 'no-such-ref')).rejects.toThrow(
      /git rebase failed:/,
    );
    expect(await client.isRebaseInProgress(repo)).toBe(false);
  });
});
