import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { createNodeFs } from '@repo/host/fs/node-fs';
import { createProcessAdapter } from '@repo/host/process/spawn';
import { parseRepoManifest } from '@repo/line/manifest';
import { beforeEach, describe, expect, it } from 'vitest';
import { parseRole } from '../domain/role.ts';
import { createGitAdapter } from '../probes.ts';
import type { JobContext, Workspace } from '../runtime/context.ts';
import {
  guardViolations,
  restoreWorktree,
  type GuardTarget,
} from '../runtime/guard-validator.ts';
import { captureWorktreeSnapshot } from '../runtime/worktree-snapshot.ts';
import { tempDir } from './support/stub-bin.ts';

const READ_ROLE = parseRole(`---
id: doctor
stage: runtime
guards:
  forbidPaths: [".git/**"]
---
audit
`);

const WRITE_ROLE = parseRole(`---
id: builder
stage: runtime
guards:
  forbidPaths: [".git/**", "*.env"]
---
build
`);

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();

const writeFile = (path: string, text: string, mode?: number): void => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  if (mode !== undefined) chmodSync(path, mode);
};

const makeJob = (repoRoot: string): JobContext => {
  const fields: Partial<JobContext> = {
    repoRoot,
    git: createGitAdapter(createProcessAdapter()),
    fs: createNodeFs(),
    manifest: parseRepoManifest({
      project: 'demo',
      memory: { enabled: false },
    }),
  };
  return fields as JobContext;
};

describe('guardViolations and restoreWorktree', () => {
  let root: string;
  let repo: string;
  let worktree: string;
  let baseSha: string;
  let workspace: Workspace;
  let job: JobContext;

  beforeEach(async () => {
    root = tempDir('guards');
    repo = join(root, 'repo');
    git(root, 'init', '-b', 'main', repo);
    git(repo, 'config', 'user.name', 'Genba Test');
    git(repo, 'config', 'user.email', 'genba-test@example.invalid');
    writeFile(join(repo, '.gitignore'), '*.env\nignored/\nnode_modules/\n');
    writeFile(join(repo, 'README.md'), 'hello\n');
    git(repo, 'add', '.');
    git(repo, 'commit', '-m', 'chore(test): init');
    baseSha = git(repo, 'rev-parse', 'HEAD');

    job = makeJob(repo);
    worktree = join(repo, '.worktrees', 'order');
    await job.git.worktreeAdd(repo, worktree, 'genba/order', 'main');
    await job.git.excludeLocally(worktree, '.cell/');
    workspace = {
      path: worktree,
      branch: 'genba/order',
      baseBranch: 'main',
      baseSha,
    };
  });

  const targetFor = async (
    permission: 'read' | 'write',
  ): Promise<GuardTarget> => {
    const startSha = await job.git.headSha(worktree);
    const snapshot = await captureWorktreeSnapshot(
      job.git,
      worktree,
      workspace.branch,
      permission,
    );
    return {
      role: permission === 'read' ? READ_ROLE : WRITE_ROLE,
      workspace,
      stationDir: join(worktree, '.cell', 'station'),
      permission,
      startSha,
      snapshot,
    };
  };

  it('catches a new gitignored file on read and write stations', async () => {
    const readTarget = await targetFor('read');
    writeFile(join(worktree, 'secret.env'), 'SECRET=1\n');

    const readViolations = await guardViolations(job, readTarget);
    expect(readViolations).toEqual([
      'read-only role "doctor" modified repository files: secret.env',
    ]);

    const writeTarget = await targetFor('write');
    writeFile(join(worktree, 'prod.env'), 'PROD=1\n');

    const writeViolations = await guardViolations(job, writeTarget);
    expect(writeViolations).toEqual([
      'path "prod.env" is forbidden by pattern "*.env"',
    ]);
  });

  it('catches .git/config and .git/hooks writes as .git/** violations', async () => {
    const target = await targetFor('write');
    const commonGit = join(repo, '.git');
    writeFile(join(commonGit, 'config'), '[core]\n\tbare = false\n');
    writeFile(
      join(commonGit, 'hooks', 'pre-commit'),
      '#!/bin/sh\nexit 1\n',
      0o755,
    );

    const violations = await guardViolations(job, target);

    expect(violations).toContain(
      'path ".git/config" is forbidden by pattern ".git/**"',
    );
    expect(violations).toContain(
      'path ".git/hooks/pre-commit" is forbidden by pattern ".git/**"',
    );
  });

  it('catches git branch and tag mutations on a read station', async () => {
    git(repo, 'branch', 'existing-branch');
    git(repo, 'tag', 'v1.0');
    const target = await targetFor('read');

    git(worktree, 'branch', 'rogue-branch');
    git(worktree, 'tag', 'v2.0');
    git(worktree, 'tag', '-d', 'v1.0');

    const violations = await guardViolations(job, target);

    expect(
      violations.some((v) => v.includes('.git/refs/heads/rogue-branch')),
    ).toBe(true);
    expect(violations.some((v) => v.includes('.git/refs/tags/v2.0'))).toBe(
      true,
    );
    expect(violations.some((v) => v.includes('.git/refs/tags/v1.0'))).toBe(
      true,
    );
    expect(
      violations.some((v) => v.includes('forbidden by pattern ".git/**"')),
    ).toBe(true);
  });

  it('ignores pre-existing node_modules, .cell outputs, and other worktree branches', async () => {
    writeFile(
      join(worktree, 'node_modules', 'pkg', 'index.js'),
      'module.exports = 1;\n',
    );
    writeFile(join(worktree, '.cell', 'audit', 'audit.md'), '# ok\n');
    const otherWt = join(repo, '.worktrees', 'other');
    await job.git.worktreeAdd(repo, otherWt, 'genba/other', 'main');

    const target = await targetFor('read');

    writeFile(join(worktree, '.cell', 'station', 'output.md'), 'done\n');
    writeFile(join(otherWt, 'other.txt'), 'other\n');
    git(otherWt, 'add', 'other.txt');
    git(otherWt, 'commit', '-m', 'feat(other): work');

    expect(await guardViolations(job, target)).toEqual([]);
  });

  it('allows commits on the station branch during a write station', async () => {
    const target = await targetFor('write');
    writeFile(join(worktree, 'app.ts'), 'export const x = 1;\n');
    git(worktree, 'add', 'app.ts');
    git(worktree, 'commit', '-m', 'feat(app): add x');

    expect(await guardViolations(job, target)).toEqual([]);
  });

  it('restores new, modified, and deleted ignored files while keeping node_modules and .cell', async () => {
    writeFile(join(worktree, 'node_modules', 'pkg', 'index.js'), 'keep\n');
    writeFile(join(worktree, '.cell', 'station', 'report.md'), 'keep cell\n');
    writeFile(join(worktree, 'ignored', 'keep.txt'), 'original\n', 0o644);
    writeFile(join(worktree, 'ignored', 'gone.txt'), 'restore me\n', 0o644);
    const target = await targetFor('read');

    writeFile(join(worktree, 'ignored', 'new.txt'), 'remove me\n');
    writeFile(join(worktree, 'ignored', 'keep.txt'), 'tampered\n');
    rmSync(join(worktree, 'ignored', 'gone.txt'));

    await restoreWorktree(job, target);

    expect(existsSync(join(worktree, 'ignored', 'new.txt'))).toBe(false);
    expect(readFileSync(join(worktree, 'ignored', 'keep.txt'), 'utf8')).toBe(
      'original\n',
    );
    expect(readFileSync(join(worktree, 'ignored', 'gone.txt'), 'utf8')).toBe(
      'restore me\n',
    );
    expect(
      readFileSync(join(worktree, 'node_modules', 'pkg', 'index.js'), 'utf8'),
    ).toBe('keep\n');
    expect(
      readFileSync(join(worktree, '.cell', 'station', 'report.md'), 'utf8'),
    ).toBe('keep cell\n');
  });

  it('restores .git/config and .git/hooks on a read station', async () => {
    const commonGit = join(repo, '.git');
    const hookPath = join(commonGit, 'hooks', 'post-checkout');
    writeFile(hookPath, '#!/bin/sh\nexit 0\n', 0o755);
    const originalConfig = readFileSync(join(commonGit, 'config'), 'utf8');
    const target = await targetFor('read');

    writeFile(join(commonGit, 'config'), '[core]\n\tbare = true\n');
    writeFile(hookPath, '#!/bin/sh\necho pwned\n', 0o644);
    writeFile(
      join(commonGit, 'hooks', 'pre-commit'),
      '#!/bin/sh\nexit 1\n',
      0o755,
    );

    await restoreWorktree(job, target);

    expect(readFileSync(join(commonGit, 'config'), 'utf8')).toBe(
      originalConfig,
    );
    expect(readFileSync(hookPath, 'utf8')).toBe('#!/bin/sh\nexit 0\n');
    expect(statSync(hookPath).mode & 0o777).toBe(0o755);
    expect(existsSync(join(commonGit, 'hooks', 'pre-commit'))).toBe(false);
  });

  it('restores branches, tags, and packed-refs on a read station without touching other worktrees', async () => {
    git(repo, 'branch', 'keep-branch');
    git(repo, 'tag', 'v1.0');
    git(repo, 'pack-refs', '--all');
    const otherWt = join(repo, '.worktrees', 'other');
    await job.git.worktreeAdd(repo, otherWt, 'genba/other', 'main');
    const keepSha = git(repo, 'rev-parse', 'keep-branch');
    const tagSha = git(repo, 'rev-parse', 'v1.0');

    const target = await targetFor('read');

    git(worktree, 'checkout', '-b', 'rogue-branch');
    git(worktree, 'tag', 'v2.0');
    git(worktree, 'branch', '-D', 'keep-branch');
    git(worktree, 'tag', '-d', 'v1.0');
    writeFile(join(otherWt, 'other.txt'), 'other\n');
    git(otherWt, 'add', 'other.txt');
    git(otherWt, 'commit', '-m', 'feat(other): advance');
    const otherSha = git(otherWt, 'rev-parse', 'HEAD');

    await restoreWorktree(job, target);

    expect(git(worktree, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe(
      'genba/order',
    );
    expect(git(repo, 'branch', '--list', 'rogue-branch')).toBe('');
    expect(git(repo, 'tag', '--list', 'v2.0')).toBe('');
    expect(git(repo, 'rev-parse', 'keep-branch')).toBe(keepSha);
    expect(git(repo, 'rev-parse', 'v1.0')).toBe(tagSha);
    expect(git(repo, 'rev-parse', 'genba/other')).toBe(otherSha);
  });
});
