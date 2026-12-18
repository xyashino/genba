import { resolve } from 'node:path';
import type { FsPort } from '@repo/host/ports/fs.port';
import type { ProcessPort } from '@repo/host/ports/process.port';
import type {
  AddedLine,
  AheadBehind,
  CommitRecord,
  DiffStat,
  GitClient,
  RebaseOutcome,
} from './types.ts';

const GIT = 'git';
const REMOTE = 'origin';
const HUNK_START = /^@@ -\d+(?:,\d+)? \+(\d+)/;
const INFO_EXCLUDE = 'info/exclude';
const DIFF_FLAGS = [
  '--no-commit-id',
  '-r',
  '-m',
  '--root',
  '--no-color',
  '--no-ext-diff',
  '--no-textconv',
  '--text',
];

const lines = (text: string): string[] => text.split('\0').filter(Boolean);

const statOf = (numstat: string): DiffStat =>
  numstat
    .split('\n')
    .filter(Boolean)
    .reduce<DiffStat>(
      (total, line) => {
        const [added = '', removed = ''] = line.split('\t');
        return {
          filesChanged: total.filesChanged + 1,
          insertions: total.insertions + (Number(added) || 0),
          deletions: total.deletions + (Number(removed) || 0),
        };
      },
      { filesChanged: 0, insertions: 0, deletions: 0 },
    );

// Headers (`+++ b/...`) only sit between `diff --git` and the first hunk; inside a hunk a `+` line is content.
const addedLinesOf = (patch: string): AddedLine[] => {
  const added: AddedLine[] = [];
  let path = '';
  let inHunk = false;
  let next = 0;
  for (const line of patch.split('\n')) {
    if (line.startsWith('diff --git ')) {
      inHunk = false;
      path = '';
      continue;
    }
    const hunk = HUNK_START.exec(line);
    if (hunk) {
      inHunk = true;
      next = Number(hunk[1]);
      continue;
    }
    if (!inHunk) {
      if (line.startsWith('+++ ')) {
        const target = line.slice(4);
        path = target === '/dev/null' ? '' : target.replace(/^b\//, '');
      }
      continue;
    }
    if (!line.startsWith('+')) continue;
    if (path !== '') added.push({ path, line: next, text: line.slice(1) });
    next += 1;
  }
  return added;
};

const gitPath = async (
  process: ProcessPort,
  worktree: string,
  subpath: string,
): Promise<string> => {
  const located = await process.run(
    GIT,
    ['rev-parse', '--git-path', subpath],
    worktree,
  );
  if (located.exitCode !== 0) {
    throw new Error(`git rev-parse failed: ${located.stderr.trim()}`);
  }
  return resolve(worktree, located.stdout.trim());
};

const rebaseInProgress = async (
  process: ProcessPort,
  fs: FsPort,
  cwd: string,
): Promise<boolean> => {
  const [mergeDir, applyDir] = await Promise.all([
    gitPath(process, cwd, 'rebase-merge'),
    gitPath(process, cwd, 'rebase-apply'),
  ]);
  return (await fs.exists(mergeDir)) || (await fs.exists(applyDir));
};

const addInfoExclude = async (
  process: ProcessPort,
  fs: FsPort,
  worktree: string,
  pattern: string,
): Promise<void> => {
  const file = await gitPath(process, worktree, INFO_EXCLUDE);
  const current = (await fs.exists(file)) ? await fs.readText(file) : '';
  if (current.split('\n').includes(pattern)) return;
  const separator = current.length > 0 && !current.endsWith('\n') ? '\n' : '';
  await fs.appendText(file, `${separator}${pattern}\n`);
};

export const createGitClient = (
  process: ProcessPort,
  fs: FsPort,
): GitClient => {
  const git = async (args: string[], cwd: string): Promise<string> => {
    const result = await process.run(GIT, args, cwd);
    if (result.exitCode !== 0) {
      throw new Error(`git ${args[0]} failed: ${result.stderr.trim()}`);
    }
    return result.stdout;
  };
  const hasOrigin = async (cwd: string): Promise<boolean> =>
    (await process.run(GIT, ['remote', 'get-url', REMOTE], cwd)).exitCode === 0;
  const fetchOrigin = async (cwd: string): Promise<void> => {
    const result = await process.run(GIT, ['fetch', REMOTE], cwd);
    if (result.exitCode !== 0) {
      throw new Error(`git fetch ${REMOTE} failed: ${result.stderr.trim()}`);
    }
  };
  const startPointOf = async (
    cwd: string,
    baseBranch: string,
  ): Promise<string> => {
    const remote = await process.run(
      GIT,
      [
        'rev-parse',
        '--verify',
        '--quiet',
        `refs/remotes/${REMOTE}/${baseBranch}`,
      ],
      cwd,
    );
    return remote.exitCode === 0 ? `${REMOTE}/${baseBranch}` : baseBranch;
  };
  return {
    baseRef: startPointOf,
    mergeBase: async (cwd, ref) =>
      (await git(['merge-base', 'HEAD', ref], cwd)).trim(),
    mergeBaseOf: async (cwd, left, right) =>
      (await git(['merge-base', left, right], cwd)).trim(),
    patchBetween: (cwd, base, head) =>
      git(
        ['diff', '--no-ext-diff', '--no-color', '--binary', base, head, '--'],
        cwd,
      ),
    statBetween: async (cwd, base, head) =>
      statOf(await git(['diff', '--numstat', base, head, '--'], cwd)),
    changedPaths: async (cwd, sinceSha) => {
      const tracked = await git(
        ['diff', '--name-only', '--no-renames', '-z', sinceSha, '--'],
        cwd,
      );
      const untracked = await git(
        ['ls-files', '--others', '--exclude-standard', '-z'],
        cwd,
      );
      return [...new Set([...lines(tracked), ...lines(untracked)])].sort();
    },
    addedPaths: async (cwd, sinceSha, dir) =>
      lines(
        await git(
          [
            'diff',
            '--name-only',
            '--diff-filter=A',
            '--no-renames',
            '-z',
            sinceSha,
            'HEAD',
            '--',
            dir,
          ],
          cwd,
        ),
      ),
    diffSince: (cwd, sha) => git(['diff', sha, 'HEAD', '--'], cwd),
    commitCountSince: async (cwd, sha) =>
      Number((await git(['rev-list', '--count', `${sha}..HEAD`], cwd)).trim()),
    commitsSince: async (cwd, sha): Promise<CommitRecord[]> => {
      const shas = (await git(['rev-list', '--reverse', `${sha}..HEAD`], cwd))
        .split('\n')
        .filter(Boolean);
      return Promise.all(
        shas.map(async (commit) => {
          const message = await git(['log', '-1', '--format=%B', commit], cwd);
          const names = await git(
            ['diff-tree', ...DIFF_FLAGS, '--name-only', '-z', commit],
            cwd,
          );
          const patch = await git(
            ['diff-tree', ...DIFF_FLAGS, '-p', '--unified=0', commit],
            cwd,
          );
          return {
            sha: commit,
            message: message.trim(),
            paths: [...new Set(lines(names))],
            added: addedLinesOf(patch),
          };
        }),
      );
    },
    commitAll: async (cwd, message, { allowEmpty, amend } = {}) => {
      await git(['add', '--all'], cwd);
      const flags = [
        ...(allowEmpty || amend ? ['--allow-empty'] : []),
        ...(amend ? ['--amend'] : []),
      ];
      await git(['commit', '--no-verify', ...flags, '-m', message], cwd);
    },
    branchHead: async (repoRoot, branch) => {
      const result = await process.run(
        GIT,
        ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`],
        repoRoot,
      );
      return result.exitCode === 0 ? result.stdout.trim() : null;
    },
    worktreeAttach: async (repoRoot, path, branch) => {
      await git(['worktree', 'prune'], repoRoot);
      await git(['worktree', 'add', path, branch], repoRoot);
    },
    currentBranch: async (cwd) =>
      (await git(['rev-parse', '--abbrev-ref', 'HEAD'], cwd)).trim(),
    isClean: async (cwd) => (await git(['status', '--porcelain'], cwd)) === '',
    worktreeAdd: async (repoRoot, path, branch, baseBranch) => {
      if (await hasOrigin(repoRoot)) {
        await fetchOrigin(repoRoot);
      }
      const startPoint = await startPointOf(repoRoot, baseBranch);
      await git(['worktree', 'add', path, '-b', branch, startPoint], repoRoot);
    },
    // Falls back to deleting the directory: a half-built or missing worktree still has to go.
    worktreeRemove: async (repoRoot, path) => {
      const result = await process.run(
        GIT,
        ['worktree', 'remove', '--force', path],
        repoRoot,
      );
      if (result.exitCode === 0) return;
      await fs.removeDir(path);
      await git(['worktree', 'prune'], repoRoot);
    },
    deleteBranch: async (repoRoot, branch) => {
      if ((await git(['branch', '--list', branch], repoRoot)).trim() === '') {
        return;
      }
      await git(['branch', '-D', branch], repoRoot);
    },
    excludeLocally: (worktree, pattern) =>
      addInfoExclude(process, fs, worktree, pattern),
    // `--no-verify`: the caller's own quality gate runs the repo's checks.
    commit: async (cwd, paths, message) => {
      await git(['add', '--', ...paths], cwd);
      await git(['commit', '--no-verify', '-m', message, '--', ...paths], cwd);
    },
    removeTracked: async (cwd, path, message) => {
      const tracked =
        (
          await process.run(
            GIT,
            ['ls-files', '--error-unmatch', '--', path],
            cwd,
          )
        ).exitCode === 0;
      if (!tracked) return false;
      await git(['rm', '-q', '--', path], cwd);
      await git(['commit', '--no-verify', '-m', message, '--', path], cwd);
      return true;
    },
    push: async (cwd, branch, replacing) => {
      const args = ['push', '--no-verify', '--set-upstream', REMOTE, branch];
      try {
        await git(args, cwd);
      } catch (error) {
        if (replacing === undefined) throw error;
        const lease = `--force-with-lease=refs/heads/${branch}:${replacing}`;
        await git([...args, lease], cwd);
      }
    },
    headSha: async (cwd) => (await git(['rev-parse', 'HEAD'], cwd)).trim(),
    status: (cwd) => git(['status', '--porcelain'], cwd),
    remoteUrl: async (cwd) => {
      const result = await process.run(GIT, ['remote', 'get-url', REMOTE], cwd);
      return result.exitCode === 0 ? result.stdout.trim() : null;
    },
    hasRemoteBranch: async (cwd, branch) =>
      (
        await process.run(
          GIT,
          ['ls-remote', '--exit-code', '--heads', REMOTE, branch],
          cwd,
        )
      ).exitCode === 0,
    hasAuthorIdentity: async (cwd) =>
      (await process.run(GIT, ['var', 'GIT_AUTHOR_IDENT'], cwd)).exitCode === 0,
    resetHard: async (cwd, sha) => {
      await git(['reset', '--hard', sha], cwd);
    },
    // `clean` never takes `-x`: ignored files must survive a discard.
    discardChanges: async (cwd) => {
      await git(['reset', '--hard', 'HEAD'], cwd);
      await git(['clean', '-fd'], cwd);
    },
    hasCommit: async (cwd, sha) =>
      (await process.run(GIT, ['cat-file', '-e', `${sha}^{commit}`], cwd))
        .exitCode === 0,
    fetch: async (cwd, ref) => {
      await git(['fetch', REMOTE, ref], cwd);
    },
    rebase: async (cwd, onto): Promise<RebaseOutcome> => {
      const wasInProgress = await rebaseInProgress(process, fs, cwd);
      const result = await process.run(GIT, ['rebase', onto], cwd);
      if (result.exitCode === 0) return 'clean';
      if (!wasInProgress && (await rebaseInProgress(process, fs, cwd))) {
        return 'conflict';
      }
      throw new Error(`git rebase failed: ${result.stderr.trim()}`);
    },
    rebaseAbort: async (cwd) => {
      await git(['rebase', '--abort'], cwd);
    },
    isRebaseInProgress: (cwd) => rebaseInProgress(process, fs, cwd),
    aheadBehind: async (cwd, base, head): Promise<AheadBehind> => {
      const output = (
        await git(
          ['rev-list', '--left-right', '--count', `${base}...${head}`],
          cwd,
        )
      ).trim();
      const [behind = '0', ahead = '0'] = output.split(/\s+/);
      return { ahead: Number(ahead), behind: Number(behind) };
    },
  };
};
