import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { OrderType, PrOutcome } from '@repo/contracts/enums';
import { DEFAULT_BUILTIN } from '@repo/line/manifest';
import { createGitAdapter } from '@repo/cell/probes';
import { createNodeFs } from '@repo/host/fs/node-fs';
import { createProcessAdapter } from '@repo/host/process/spawn';
import { orderBranchOf } from '@repo/line/branch';
import { orderRunsDirOf, runSummaryPathOf } from '@repo/line/cells';
import { WORKTREES_DIR } from '@repo/line/runtime-paths';
import { formatRunSummary } from '@repo/line/memory';
import { runClean } from '../cli/commands/clean.ts';
import type { CliDeps } from '../cli/context.ts';

const GIT_ENV = {
  ...process.env,
  GIT_AUTHOR_NAME: 'genba-test',
  GIT_AUTHOR_EMAIL: 'genba-test@example.com',
  GIT_COMMITTER_NAME: 'genba-test',
  GIT_COMMITTER_EMAIL: 'genba-test@example.com',
};
const RECORDED_AT = '2026-11-29T20:00:00.000Z';
const COMMITTED_BEFORE_RUN = '2026-11-29T19:00:00.000Z';
const COMMITTED_AFTER_RUN = '2026-11-29T21:00:00.000Z';

const tempDirs: string[] = [];

const git = (cwd: string, args: string[]): string =>
  execFileSync('git', args, { cwd, env: GIT_ENV, encoding: 'utf8' });

const commitAt = (cwd: string, message: string, committedAt: string): void => {
  execFileSync('git', ['commit', '-q', '-m', message], {
    cwd,
    env: { ...GIT_ENV, GIT_COMMITTER_DATE: committedAt },
    encoding: 'utf8',
  });
};

const makeRepo = (): string => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'genba-clean-')));
  tempDirs.push(dir);
  git(dir, ['init', '-q', '-b', 'main']);
  mkdirSync(join(dir, '.genba'), { recursive: true });
  writeFileSync(
    join(dir, '.genba/config.json'),
    JSON.stringify({ project: 'demo', builtin: DEFAULT_BUILTIN }),
  );
  git(dir, ['add', '.']);
  commitAt(dir, 'init', COMMITTED_BEFORE_RUN);
  return dir;
};

const startOrder = (
  repo: string,
  slug: string,
  type?: OrderType | null,
): void => {
  git(repo, [
    'worktree',
    'add',
    '-q',
    '-b',
    orderBranchOf(slug, type),
    join(repo, WORKTREES_DIR, slug),
    'main',
  ]);
};

const commitInOrder = (
  repo: string,
  slug: string,
  committedAt: string,
): void => {
  const worktree = join(repo, WORKTREES_DIR, slug);
  writeFileSync(join(worktree, `${slug}.txt`), committedAt);
  git(worktree, ['add', '.']);
  commitAt(worktree, `work on ${slug}`, committedAt);
};

const ignorePaths = (repo: string, patterns: string[]): void => {
  writeFileSync(join(repo, '.gitignore'), `${patterns.join('\n')}\n`);
  git(repo, ['add', '.gitignore']);
  commitAt(repo, 'ignore rules', COMMITTED_BEFORE_RUN);
};

const addOrder = (
  repo: string,
  slug: string,
  merged: boolean,
  committedAt = COMMITTED_BEFORE_RUN,
  type?: OrderType | null,
): void => {
  startOrder(repo, slug, type);
  commitInOrder(repo, slug, committedAt);
  if (merged)
    git(repo, ['merge', '-q', '--ff-only', orderBranchOf(slug, type)]);
};

const writeRun = (
  repo: string,
  orderId: string,
  slug: string,
  prNumber: number,
): void => {
  mkdirSync(join(repo, orderRunsDirOf(orderId)), { recursive: true });
  writeFileSync(
    join(repo, runSummaryPathOf(orderId)),
    formatRunSummary({
      orderId,
      slug,
      title: `Task ${slug}`,
      line: 'standard',
      outcome: 'delivered',
      prNumber,
      prUrl: `https://github.com/org/repo/pull/${prNumber}`,
      recordedAt: RECORDED_AT,
      stations: [{ stationId: 'build', status: 'passed', attemptsUsed: 1 }],
      notes: [],
    }),
  );
};

const worktreeExists = (repo: string, slug: string): boolean =>
  existsSync(join(repo, WORKTREES_DIR, slug));

const branchExists = (
  repo: string,
  slug: string,
  type?: OrderType | null,
): boolean =>
  git(repo, ['branch', '--list', orderBranchOf(slug, type)]).trim() !== '';

const depsOf = (
  repo: string,
  prStates: Record<number, PrOutcome>,
  outputs: string[],
): CliDeps => {
  const processes = createProcessAdapter();
  return {
    cwd: repo,
    port: 7072,
    selfCommand: ['genba'],
    buildCommit: null,
    sourceDir: null,
    binaryPath: process.execPath,
    fs: createNodeFs(),
    readTextIfPresent: () => undefined,
    git: createGitAdapter(processes),
    process: processes,
    catalog: {} as CliDeps['catalog'],
    forgeOf: () => ({
      publishPr: vi.fn(),
      upsertAndonIssue: vi.fn(),
      checkAuth: async () => true,
      getPrStatus: async (_cwd, prNumber) => prStates[prNumber] ?? 'open',
      getPrInfo: async () => {
        throw new Error('not used by clean');
      },
      getPrChecks: async () => [],
    }),
    out: (line) => outputs.push(line),
    err: vi.fn(),
  };
};

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('genba clean', () => {
  it('removes closed PR runs with their worktree and branch', async () => {
    const repo = makeRepo();
    addOrder(repo, 'abandoned', false);
    writeRun(repo, 'ord-abandoned', 'abandoned', 10);

    const code = await runClean(depsOf(repo, { 10: 'closed' }, []), {
      dryRun: false,
      json: false,
    });

    expect(code).toBe(0);
    expect(existsSync(join(repo, orderRunsDirOf('ord-abandoned')))).toBe(false);
    expect(worktreeExists(repo, 'abandoned')).toBe(false);
    expect(branchExists(repo, 'abandoned')).toBe(false);
  });

  it('removes merged branches and worktrees but keeps merged runs for dream', async () => {
    const repo = makeRepo();
    addOrder(repo, 'shipped', true);
    writeRun(repo, 'ord-shipped', 'shipped', 20);
    addOrder(repo, 'landed', true);

    const outputs: string[] = [];
    const code = await runClean(depsOf(repo, { 20: 'merged' }, outputs), {
      dryRun: false,
      json: true,
    });

    expect(code).toBe(0);
    expect(worktreeExists(repo, 'shipped')).toBe(false);
    expect(branchExists(repo, 'shipped')).toBe(false);
    expect(worktreeExists(repo, 'landed')).toBe(false);
    expect(branchExists(repo, 'landed')).toBe(false);
    expect(existsSync(join(repo, orderRunsDirOf('ord-shipped')))).toBe(true);
    expect(JSON.parse(outputs[0]!)).toMatchObject({
      runs: [],
      orders: ['landed', 'shipped'],
    });
  });

  it('keeps open PR work and unknown unmerged branches', async () => {
    const repo = makeRepo();
    addOrder(repo, 'in-review', false);
    writeRun(repo, 'ord-in-review', 'in-review', 30);
    addOrder(repo, 'wip', false);

    const code = await runClean(depsOf(repo, { 30: 'open' }, []), {
      dryRun: false,
      json: false,
    });

    expect(code).toBe(0);
    expect(existsSync(join(repo, orderRunsDirOf('ord-in-review')))).toBe(true);
    expect(worktreeExists(repo, 'in-review')).toBe(true);
    expect(branchExists(repo, 'in-review')).toBe(true);
    expect(worktreeExists(repo, 'wip')).toBe(true);
    expect(branchExists(repo, 'wip')).toBe(true);
  });

  it('reports removals in dry-run without deleting anything', async () => {
    const repo = makeRepo();
    addOrder(repo, 'closed-work', false);
    writeRun(repo, 'ord-closed-work', 'closed-work', 40);

    const outputs: string[] = [];
    const code = await runClean(depsOf(repo, { 40: 'closed' }, outputs), {
      dryRun: true,
      json: true,
    });

    expect(code).toBe(0);
    expect(JSON.parse(outputs[0]!)).toEqual({
      dryRun: true,
      runs: ['ord-closed-work'],
      orders: ['closed-work'],
    });
    expect(existsSync(join(repo, orderRunsDirOf('ord-closed-work')))).toBe(
      true,
    );
    expect(worktreeExists(repo, 'closed-work')).toBe(true);
    expect(branchExists(repo, 'closed-work')).toBe(true);
  });

  it('keeps a fresh order with no commits even when it has edits', async () => {
    const repo = makeRepo();
    startOrder(repo, 'drafting');
    writeFileSync(join(repo, WORKTREES_DIR, 'drafting', 'notes.txt'), 'wip');

    const code = await runClean(depsOf(repo, {}, []), {
      dryRun: false,
      json: false,
    });

    expect(code).toBe(0);
    expect(worktreeExists(repo, 'drafting')).toBe(true);
    expect(branchExists(repo, 'drafting')).toBe(true);
  });

  it('keeps a merged order whose worktree has uncommitted edits', async () => {
    const repo = makeRepo();
    addOrder(repo, 'edited-after-merge', true);
    writeFileSync(
      join(repo, WORKTREES_DIR, 'edited-after-merge', 'unsaved.txt'),
      'wip',
    );

    const code = await runClean(depsOf(repo, {}, []), {
      dryRun: false,
      json: false,
    });

    expect(code).toBe(0);
    expect(worktreeExists(repo, 'edited-after-merge')).toBe(true);
    expect(branchExists(repo, 'edited-after-merge')).toBe(true);
  });

  it('keeps a fresh order with no commits and no edits', async () => {
    const repo = makeRepo();
    startOrder(repo, 'just-started');

    const code = await runClean(depsOf(repo, {}, []), {
      dryRun: false,
      json: false,
    });

    expect(code).toBe(0);
    expect(worktreeExists(repo, 'just-started')).toBe(true);
    expect(branchExists(repo, 'just-started')).toBe(true);
  });

  it('keeps a fresh order whose base has moved on since it started', async () => {
    const repo = makeRepo();
    startOrder(repo, 'behind');
    writeFileSync(join(repo, 'base-moved.txt'), 'later');
    git(repo, ['add', 'base-moved.txt']);
    git(repo, ['commit', '-q', '-m', 'advance main']);

    const code = await runClean(depsOf(repo, {}, []), {
      dryRun: false,
      json: false,
    });

    expect(code).toBe(0);
    expect(worktreeExists(repo, 'behind')).toBe(true);
    expect(branchExists(repo, 'behind')).toBe(true);
  });

  it('finishes cleanup on retry after a branch deletion fails midway', async () => {
    const repo = makeRepo();
    addOrder(repo, 'flaky', false);
    writeRun(repo, 'ord-flaky', 'flaky', 50);
    const deps = depsOf(repo, { 50: 'closed' }, []);
    let failed = false;
    const flaky: CliDeps = {
      ...deps,
      git: {
        ...deps.git,
        deleteBranch: async (root, branch) => {
          if (failed) return deps.git.deleteBranch(root, branch);
          failed = true;
          throw new Error('disk busy');
        },
      },
    };

    await expect(
      runClean(flaky, { dryRun: false, json: false }),
    ).rejects.toThrow('disk busy');
    expect(branchExists(repo, 'flaky')).toBe(true);

    const code = await runClean(deps, { dryRun: false, json: false });

    expect(code).toBe(0);
    expect(worktreeExists(repo, 'flaky')).toBe(false);
    expect(branchExists(repo, 'flaky')).toBe(false);
    expect(existsSync(join(repo, orderRunsDirOf('ord-flaky')))).toBe(false);
  });

  it('keeps a worktree folder that has no branch, even with a closed run', async () => {
    const repo = makeRepo();
    mkdirSync(join(repo, WORKTREES_DIR, 'orphan'), { recursive: true });
    writeRun(repo, 'ord-orphan', 'orphan', 60);

    const code = await runClean(depsOf(repo, { 60: 'closed' }, []), {
      dryRun: false,
      json: false,
    });

    expect(code).toBe(0);
    expect(worktreeExists(repo, 'orphan')).toBe(true);
  });

  it('keeps a reused order name with no commits after its closed run', async () => {
    const repo = makeRepo();
    writeRun(repo, 'ord-reused', 'reused', 70);
    startOrder(repo, 'reused');

    const code = await runClean(depsOf(repo, { 70: 'closed' }, []), {
      dryRun: false,
      json: false,
    });

    expect(code).toBe(0);
    expect(worktreeExists(repo, 'reused')).toBe(true);
    expect(branchExists(repo, 'reused')).toBe(true);
  });

  it('keeps a reused order name with uncommitted edits after its closed run', async () => {
    const repo = makeRepo();
    writeRun(repo, 'ord-reused-edit', 'reused-edit', 71);
    startOrder(repo, 'reused-edit');
    writeFileSync(
      join(repo, WORKTREES_DIR, 'reused-edit', 'unsaved.txt'),
      'wip',
    );

    const code = await runClean(depsOf(repo, { 71: 'closed' }, []), {
      dryRun: false,
      json: false,
    });

    expect(code).toBe(0);
    expect(worktreeExists(repo, 'reused-edit')).toBe(true);
    expect(branchExists(repo, 'reused-edit')).toBe(true);
  });

  it('keeps a reused order name with a commit made after its closed run was recorded', async () => {
    const repo = makeRepo();
    writeRun(repo, 'ord-again', 'again', 72);
    addOrder(repo, 'again', false, COMMITTED_AFTER_RUN);

    const code = await runClean(depsOf(repo, { 72: 'closed' }, []), {
      dryRun: false,
      json: false,
    });

    expect(code).toBe(0);
    expect(worktreeExists(repo, 'again')).toBe(true);
    expect(branchExists(repo, 'again')).toBe(true);
  });

  it('keeps a merged PR order whose worktree holds git-ignored files', async () => {
    const repo = makeRepo();
    ignorePaths(repo, ['.env']);
    addOrder(repo, 'secrets', true);
    writeRun(repo, 'ord-secrets', 'secrets', 90);
    writeFileSync(join(repo, WORKTREES_DIR, 'secrets', '.env'), 'local');

    const code = await runClean(depsOf(repo, { 90: 'merged' }, []), {
      dryRun: false,
      json: false,
    });

    expect(code).toBe(0);
    expect(worktreeExists(repo, 'secrets')).toBe(true);
    expect(branchExists(repo, 'secrets')).toBe(true);
    expect(existsSync(join(repo, WORKTREES_DIR, 'secrets', '.env'))).toBe(true);
  });

  it('removes a merged PR order whose worktree holds only regenerated output', async () => {
    const repo = makeRepo();
    ignorePaths(repo, ['node_modules/', '.cell/']);
    addOrder(repo, 'built', true);
    writeRun(repo, 'ord-built', 'built', 91);
    const worktree = join(repo, WORKTREES_DIR, 'built');
    mkdirSync(join(worktree, 'node_modules', 'pkg'), { recursive: true });
    writeFileSync(join(worktree, 'node_modules', 'pkg', 'index.js'), 'built');
    mkdirSync(join(worktree, '.cell', 'build'), { recursive: true });
    writeFileSync(join(worktree, '.cell', 'build', 'report.md'), 'done');

    const code = await runClean(depsOf(repo, { 91: 'merged' }, []), {
      dryRun: false,
      json: false,
    });

    expect(code).toBe(0);
    expect(worktreeExists(repo, 'built')).toBe(false);
    expect(branchExists(repo, 'built')).toBe(false);
  });

  it('keeps a merged PR order whose worktree has uncommitted edits', async () => {
    const repo = makeRepo();
    addOrder(repo, 'merged-dirty', true);
    writeRun(repo, 'ord-merged-dirty', 'merged-dirty', 80);
    writeFileSync(
      join(repo, WORKTREES_DIR, 'merged-dirty', 'unsaved.txt'),
      'wip',
    );

    const code = await runClean(depsOf(repo, { 80: 'merged' }, []), {
      dryRun: false,
      json: false,
    });

    expect(code).toBe(0);
    expect(worktreeExists(repo, 'merged-dirty')).toBe(true);
    expect(branchExists(repo, 'merged-dirty')).toBe(true);
  });

  it('removes merged and closed conventional-type order branches and reports branch names', async () => {
    const repo = makeRepo();
    addOrder(repo, 'typed-merged', true, COMMITTED_BEFORE_RUN, 'feat');
    addOrder(repo, 'typed-closed', false, COMMITTED_BEFORE_RUN, 'fix');
    writeRun(repo, 'ord-typed-closed', 'typed-closed', 100);
    const outputs: string[] = [];

    const code = await runClean(depsOf(repo, { 100: 'closed' }, outputs), {
      dryRun: false,
      json: false,
    });

    expect(code).toBe(0);
    expect(worktreeExists(repo, 'typed-merged')).toBe(false);
    expect(branchExists(repo, 'typed-merged', 'feat')).toBe(false);
    expect(worktreeExists(repo, 'typed-closed')).toBe(false);
    expect(branchExists(repo, 'typed-closed', 'fix')).toBe(false);
    expect(outputs[0]).toContain(
      'removed order typed-merged (worktree and feat/typed-merged)',
    );
    expect(outputs[0]).toContain(
      'removed order typed-closed (worktree and fix/typed-closed)',
    );
  });

  it('keeps open PR conventional-type order branches', async () => {
    const repo = makeRepo();
    addOrder(repo, 'typed-open', false, COMMITTED_BEFORE_RUN, 'feat');
    writeRun(repo, 'ord-typed-open', 'typed-open', 101);

    const code = await runClean(depsOf(repo, { 101: 'open' }, []), {
      dryRun: false,
      json: false,
    });

    expect(code).toBe(0);
    expect(worktreeExists(repo, 'typed-open')).toBe(true);
    expect(branchExists(repo, 'typed-open', 'feat')).toBe(true);
  });

  it('ignores merged human conventional-type branches without a worktree or run', async () => {
    const repo = makeRepo();
    git(repo, ['checkout', '-q', '-b', 'feat/human-work']);
    writeFileSync(join(repo, 'human.txt'), 'mine');
    git(repo, ['add', 'human.txt']);
    commitAt(repo, 'human commit', COMMITTED_BEFORE_RUN);
    git(repo, ['checkout', '-q', 'main']);
    git(repo, ['merge', '-q', '--ff-only', 'feat/human-work']);
    const outputs: string[] = [];

    const code = await runClean(depsOf(repo, {}, outputs), {
      dryRun: false,
      json: true,
    });

    expect(code).toBe(0);
    expect(git(repo, ['branch', '--list', 'feat/human-work']).trim()).not.toBe(
      '',
    );
    expect(JSON.parse(outputs[0]!)).toEqual({
      dryRun: false,
      runs: [],
      orders: [],
    });
  });

  it('finishes cleanup on retry for a conventional-type branch after delete failure', async () => {
    const repo = makeRepo();
    addOrder(repo, 'typed-flaky', false, COMMITTED_BEFORE_RUN, 'fix');
    writeRun(repo, 'ord-typed-flaky', 'typed-flaky', 102);
    const deps = depsOf(repo, { 102: 'closed' }, []);
    let failed = false;
    const flaky: CliDeps = {
      ...deps,
      git: {
        ...deps.git,
        deleteBranch: async (root, branch) => {
          if (failed) return deps.git.deleteBranch(root, branch);
          failed = true;
          throw new Error('disk busy');
        },
      },
    };

    await expect(
      runClean(flaky, { dryRun: false, json: false }),
    ).rejects.toThrow('disk busy');
    expect(worktreeExists(repo, 'typed-flaky')).toBe(false);
    expect(branchExists(repo, 'typed-flaky', 'fix')).toBe(true);

    const code = await runClean(deps, { dryRun: false, json: false });

    expect(code).toBe(0);
    expect(branchExists(repo, 'typed-flaky', 'fix')).toBe(false);
    expect(existsSync(join(repo, orderRunsDirOf('ord-typed-flaky')))).toBe(
      false,
    );
  });
});
