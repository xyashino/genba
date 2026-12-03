import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { createGitAdapter } from '../adapters/git/git.ts';
import { parseRole } from '../domain/role.ts';
import type { RoleDefinition } from '../domain/role.ts';
import {
  guardViolations,
  restoreWorktree,
  snapshotOf,
} from '../runtime/guard-validator.ts';
import type { GuardTarget } from '../runtime/guard-validator.ts';
import { createNodeFs } from '@repo/host/fs/node-fs';
import { createProcessAdapter } from '@repo/host/process/spawn';
import { tempDir } from './support/stub-bin.ts';

const READER = parseRole('---\nid: reader\nstage: runtime\n---\nbody\n');

const job = {
  git: createGitAdapter(createProcessAdapter()),
  fs: createNodeFs(),
  manifest: { memory: '.genba/memory' },
};

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();

const writeFile = (path: string, text: string): void => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
};

const roleWithGuards = (guards: string): RoleDefinition =>
  parseRole(`---\nid: writer\nstage: runtime\nguards:\n${guards}\n---\nbody\n`);

const roleWith = (forbidPaths: string): RoleDefinition =>
  roleWithGuards(`  forbidPaths: [${forbidPaths}]`);

describe('guard checks for ignored files and .git state', () => {
  let repo: string;

  const startStation = async (
    role: RoleDefinition,
    permission: 'read' | 'write',
    path: string = repo,
  ): Promise<GuardTarget> => ({
    role,
    workspace: {
      path,
      branch: await job.git.currentBranch(path),
      baseBranch: 'main',
      baseSha: git(path, 'rev-parse', 'HEAD'),
    },
    stationDir: join(path, '.cell', 'build'),
    permission,
    startSha: git(path, 'rev-parse', 'HEAD'),
    ...(await snapshotOf(job.git, path)),
  });

  beforeEach(() => {
    const root = tempDir('guard');
    repo = join(root, 'repo');
    git(root, 'init', '-b', 'main', repo);
    git(repo, 'config', 'user.name', 'Genba Test');
    git(repo, 'config', 'user.email', 'genba-test@example.invalid');
    writeFile(join(repo, '.gitignore'), 'node_modules/\ndist/\n.cell/\n');
    writeFile(join(repo, 'README.md'), 'readme\n');
    git(repo, 'add', '--all');
    git(repo, 'commit', '-m', 'chore(test): seed repo');
    writeFile(join(repo, 'node_modules/old/index.js'), 'old\n');
    writeFile(join(repo, '.cell/build/report.md'), '## Changes\n');
  });

  it('blocks a read-only station from writing gitignored files', async () => {
    const target = await startStation(READER, 'read');

    writeFile(join(repo, 'dist/bundle.js'), 'built\n');

    expect(await guardViolations(job, target)).toEqual([
      'read-only role "reader" modified repository files: dist/bundle.js',
    ]);
  });

  it('matches forbidPaths against gitignored files', async () => {
    const target = await startStation(roleWith("'dist/**'"), 'write');

    writeFile(join(repo, 'dist/bundle.js'), 'built\n');

    expect(await guardViolations(job, target)).toEqual([
      'path "dist/bundle.js" is forbidden by pattern "dist/**"',
    ]);
  });

  it('blocks a .git/config change under forbidPaths .git/**', async () => {
    const target = await startStation(roleWith("'.git/**'"), 'write');

    git(repo, 'config', 'alias.co', 'checkout');

    expect(await guardViolations(job, target)).toEqual([
      'path ".git/config" is forbidden by pattern ".git/**"',
    ]);
  });

  it('blocks a .git/hooks write under forbidPaths .git/**', async () => {
    const target = await startStation(roleWith("'.git/**'"), 'write');

    writeFile(join(repo, '.git/hooks/pre-commit'), '#!/bin/sh\nexit 1\n');

    expect(await guardViolations(job, target)).toEqual([
      'path ".git/hooks/pre-commit" is forbidden by pattern ".git/**"',
    ]);
  });

  it('blocks a read-only station from writing into .git', async () => {
    const target = await startStation(READER, 'read');

    writeFile(join(repo, '.git/hooks/pre-commit'), '#!/bin/sh\nexit 1\n');

    expect(await guardViolations(job, target)).toEqual([
      'read-only role "reader" modified repository files: .git/hooks/pre-commit',
    ]);
  });

  it('catches .git/config writes made from a linked worktree', async () => {
    const linked = join(dirname(repo), 'linked');
    git(repo, 'worktree', 'add', '-b', 'genba/linked', linked);
    const target = await startStation(roleWith("'.git/**'"), 'write', linked);

    git(linked, 'config', 'alias.co', 'checkout');

    expect(await guardViolations(job, target)).toEqual([
      'path ".git/config" is forbidden by pattern ".git/**"',
    ]);
  });

  it('ignores gitignored files that were already there when the station started', async () => {
    const target = await startStation(READER, 'read');

    expect(await guardViolations(job, target)).toEqual([]);
  });

  it('ignores the station output folder under .cell', async () => {
    const target = await startStation(READER, 'read');

    writeFile(join(repo, '.cell/build/prompt.md'), 'prompt\n');

    expect(await guardViolations(job, target)).toEqual([]);
  });

  it('removes gitignored files a read-only station created', async () => {
    const target = await startStation(READER, 'read');
    writeFile(join(repo, 'dist/bundle.js'), 'built\n');
    writeFile(join(repo, 'node_modules/new/pkg.js'), 'new\n');

    await restoreWorktree(job, target);

    expect(existsSync(join(repo, 'dist/bundle.js'))).toBe(false);
    expect(existsSync(join(repo, 'node_modules/new/pkg.js'))).toBe(false);
  });

  it('keeps node_modules and .cell output that predate a read-only station', async () => {
    const target = await startStation(READER, 'read');
    writeFile(join(repo, 'dist/bundle.js'), 'built\n');

    await restoreWorktree(job, target);

    expect(existsSync(join(repo, 'node_modules/old/index.js'))).toBe(true);
    expect(existsSync(join(repo, '.cell/build/report.md'))).toBe(true);
  });

  it('blocks a read-only station from changing .git/config', async () => {
    const target = await startStation(READER, 'read');

    git(repo, 'config', 'alias.co', 'checkout');

    expect(await guardViolations(job, target)).toEqual([
      'read-only role "reader" modified repository files: .git/config',
    ]);
  });

  it('blocks a read-only station from editing a gitignored file that predates it', async () => {
    const target = await startStation(READER, 'read');

    writeFile(join(repo, 'node_modules/old/index.js'), 'edited\n');

    expect(await guardViolations(job, target)).toEqual([
      'read-only role "reader" modified repository files: node_modules/old/index.js',
    ]);
  });

  it('blocks a read-only station from deleting a gitignored file that predates it', async () => {
    const target = await startStation(READER, 'read');

    rmSync(join(repo, 'node_modules/old/index.js'));

    expect(await guardViolations(job, target)).toEqual([
      'read-only role "reader" modified repository files: node_modules/old/index.js',
    ]);
  });

  it('restores .git/config and hooks that a read-only station changed', async () => {
    const target = await startStation(READER, 'read');
    const hook = join(repo, '.git/hooks/pre-push.sample');
    const mode = statSync(hook).mode & 0o777;
    const original = readFileSync(hook);
    const applypatch = join(repo, '.git/hooks/applypatch-msg.sample');
    const originalApplypatch = readFileSync(applypatch);
    rmSync(hook);
    writeFile(applypatch, 'changed\n');
    writeFile(join(repo, '.git/hooks/pre-commit'), '#!/bin/sh\nexit 1\n');
    git(repo, 'config', 'alias.co', 'checkout');

    await restoreWorktree(job, target);

    expect(existsSync(join(repo, '.git/hooks/pre-commit'))).toBe(false);
    expect(readFileSync(applypatch)).toEqual(originalApplypatch);
    expect(readFileSync(hook)).toEqual(original);
    expect(statSync(hook).mode & 0o777).toBe(mode);
    expect(git(repo, 'config', '--local', '--list')).not.toContain(
      'alias.co=checkout',
    );
  });

  it('restores shared .git/config changed from a linked worktree', async () => {
    const linked = join(dirname(repo), 'linked');
    git(repo, 'worktree', 'add', '-b', 'genba/linked', linked);
    const target = await startStation(READER, 'read', linked);

    git(linked, 'config', 'alias.co', 'checkout');
    await restoreWorktree(job, target);

    expect(git(repo, 'config', '--local', '--list')).not.toContain(
      'alias.co=checkout',
    );
  });

  it('accepts gitignored build output outside allowPaths', async () => {
    const target = await startStation(
      roleWithGuards("  allowPaths: ['.genba/memory/**']"),
      'write',
    );

    writeFile(join(repo, 'dist/bundle.js'), 'built\n');

    expect(await guardViolations(job, target)).toEqual([]);
  });

  it('rejects a tracked change outside allowPaths', async () => {
    const target = await startStation(
      roleWithGuards("  allowPaths: ['.genba/memory/**']"),
      'write',
    );

    writeFile(join(repo, 'README.md'), 'edited\n');

    expect(await guardViolations(job, target)).toEqual([
      'path "README.md" is outside allowed paths (.genba/memory/**)',
    ]);
  });

  it('rejects a .git/config change outside allowPaths', async () => {
    const target = await startStation(
      roleWithGuards("  allowPaths: ['.genba/memory/**']"),
      'write',
    );

    git(repo, 'config', 'alias.co', 'checkout');

    expect(await guardViolations(job, target)).toEqual([
      'path ".git/config" is outside allowed paths (.genba/memory/**)',
    ]);
  });

  it('rejects a gitignored file a write station force-adds outside allowPaths', async () => {
    writeFile(join(repo, 'dist/pre.js'), 'pre\n');
    const target = await startStation(
      roleWithGuards("  allowPaths: ['src/**']"),
      'write',
    );

    git(repo, 'add', '-f', 'dist/pre.js');

    expect(await guardViolations(job, target)).toEqual([
      'path ".git/index" is outside allowed paths (src/**)',
      'path "dist/pre.js" is outside allowed paths (src/**)',
    ]);
  });

  it('blocks a read-only station from committing to its own branch', async () => {
    const target = await startStation(READER, 'read');

    git(repo, 'commit', '--allow-empty', '-m', 'chore(test): empty');

    expect(await guardViolations(job, target)).toEqual([
      'read-only role "reader" modified repository files: .git/refs/heads/main',
    ]);
  });

  it('ignores commits another linked worktree makes during a read-only station', async () => {
    const linked = join(dirname(repo), 'linked');
    git(repo, 'worktree', 'add', '-b', 'genba/linked', linked);
    const target = await startStation(READER, 'read');

    writeFile(join(linked, 'feature.txt'), 'feature\n');
    git(linked, 'add', '--all');
    git(linked, 'commit', '-m', 'feat(test): linked change');

    expect(await guardViolations(job, target)).toEqual([]);
  });

  it('keeps a branch.* entry another linked worktree wrote while a read-only station restored config', async () => {
    const linked = join(dirname(repo), 'linked');
    git(repo, 'worktree', 'add', '-b', 'genba/linked', linked);
    const target = await startStation(READER, 'read');

    git(repo, 'config', 'alias.co', 'checkout');
    git(linked, 'config', 'branch.genba/linked.remote', 'origin');
    await restoreWorktree(job, target);

    expect(git(repo, 'config', '--local', '--list')).not.toContain(
      'alias.co=checkout',
    );
    expect(
      git(repo, 'config', '--local', '--get', 'branch.genba/linked.remote'),
    ).toBe('origin');
  });

  it('blocks a write station from staging into the index under forbidPaths .git/**', async () => {
    const target = await startStation(roleWith("'.git/**'"), 'write');
    writeFile(join(repo, 'new.txt'), 'new\n');

    git(repo, 'add', 'new.txt');

    expect(await guardViolations(job, target)).toEqual([
      'path ".git/index" is forbidden by pattern ".git/**"',
    ]);
  });

  it('passes the guard after a read-only station is restored from its writes', async () => {
    const target = await startStation(READER, 'read');
    writeFile(join(repo, 'dist/bundle.js'), 'built\n');
    writeFile(join(repo, '.git/hooks/applypatch-msg.sample'), 'changed\n');
    git(repo, 'config', 'alias.co', 'checkout');

    await restoreWorktree(job, target);

    expect(await guardViolations(job, target)).toEqual([]);
  });

  it('gives the same clean result when a read-only station is restored twice', async () => {
    const target = await startStation(READER, 'read');
    writeFile(join(repo, 'dist/bundle.js'), 'built\n');
    writeFile(join(repo, '.git/hooks/applypatch-msg.sample'), 'changed\n');
    git(repo, 'config', 'alias.co', 'checkout');

    await restoreWorktree(job, target);
    const configAfterFirst = git(repo, 'config', '--local', '--list');
    await restoreWorktree(job, target);

    expect(git(repo, 'config', '--local', '--list')).toEqual(configAfterFirst);
    expect(existsSync(join(repo, 'dist/bundle.js'))).toBe(false);
    expect(await guardViolations(job, target)).toEqual([]);
  });
});
