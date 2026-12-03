import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { chmod, mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { baseRefOf } from '@repo/line/branch';
import type { GitPort } from '../../ports/git.port.ts';
import type { ProcessPort } from '@repo/host/ports/process.port';
import type { ScannedLine } from '@repo/line/secrets';
import { addInfoExclude } from './exclude.ts';

const GIT = 'git';
const GIT_PREFIX = '.git/';
const REMOTE = 'origin';
const HUNK_START = /^@@ -\d+(?:,\d+)? \+(\d+)/;
const HOOKS_DIR = 'hooks';
const CONFIG_FILE = 'config';
const CONFIG_PATH = `${GIT_PREFIX}${CONFIG_FILE}`;
const INDEX_FILE = 'index';
const PERMISSION_BITS = 0o777;
// Other Cells write their own `branch.*` tracking entries into the shared config on every push.
const OTHER_BRANCHES_CONFIG = 'branch.';
const SECTION_HEADER = /^\s*\[/;
const BRANCH_SECTION = /^\s*\[branch(?:\s+"|\])/i;

// Headers (`+++ b/...`) only sit between `diff --git` and the first hunk; inside a hunk a `+` line is content.
const addedLinesOf = (patch: string): ScannedLine[] => {
  const added: ScannedLine[] = [];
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

const fingerprintOf = (path: string): string => {
  const stat = statSync(path, { throwIfNoEntry: false });
  return stat === undefined ? 'missing' : `${stat.size}:${stat.mtimeMs}`;
};

const entriesUnder = (path: string): string[] => {
  const stat = statSync(path, { throwIfNoEntry: false });
  if (stat === undefined) return [];
  if (!stat.isDirectory()) return [path];
  return readdirSync(path)
    .sort()
    .flatMap((name) => entriesUnder(join(path, name)));
};

// Hooks are small, so content is compared: a same-size rewrite within one mtime tick still counts.
const gitFileFingerprintOf = (path: string): string => {
  const stat = statSync(path, { throwIfNoEntry: false });
  if (stat === undefined) return 'missing';
  const digest = createHash('sha256').update(readFileSync(path)).digest('hex');
  return `${stat.mode & PERMISSION_BITS}:${digest}`;
};

// Shared by every linked worktree: the common dir, not the worktree's own `.git` file.
const gitFilesOf = (commonDir: string): string[] => [
  ...entriesUnder(join(commonDir, CONFIG_FILE)),
  ...entriesUnder(join(commonDir, HOOKS_DIR)),
];

const gitPathOf = (commonDir: string, file: string): string =>
  `${GIT_PREFIX}${relative(commonDir, file).split(sep).join('/')}`;

const configSectionsOf = (
  text: string,
): { own: string[]; branch: string[] } => {
  const own: string[] = [];
  const branch: string[] = [];
  let inBranch = false;
  for (const line of text.split('\n')) {
    if (SECTION_HEADER.test(line)) inBranch = BRANCH_SECTION.test(line);
    if (inBranch) {
      branch.push(line);
    } else {
      own.push(line);
    }
  }
  return { own, branch };
};

// Restoring the backup must not erase `branch.*` sections other Cells wrote since the station started.
const configWithCurrentBranches = (
  backup: Uint8Array,
  current: string,
): string => {
  const { own } = configSectionsOf(Buffer.from(backup).toString('utf8'));
  const { branch } = configSectionsOf(current);
  return [...own, ...branch].join('\n');
};

export const createGitAdapter = (process: ProcessPort): GitPort => {
  const git = async (args: string[], cwd: string): Promise<string> => {
    const result = await process.run(GIT, args, cwd);
    if (result.exitCode !== 0) {
      throw new Error(`git ${args[0]} failed: ${result.stderr.trim()}`);
    }
    return result.stdout;
  };
  const commonDirOf = async (cwd: string): Promise<string> =>
    resolve(cwd, (await git(['rev-parse', '--git-common-dir'], cwd)).trim());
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
    return baseRefOf(baseBranch, remote.exitCode === 0);
  };
  const lines = (text: string): string[] => text.split('\0').filter(Boolean);
  return {
    baseRef: startPointOf,
    mergeBase: async (cwd, ref) =>
      (await git(['merge-base', 'HEAD', ref], cwd)).trim(),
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
    workspaceState: async (cwd) => {
      const state: Record<string, string> = {};
      const ignored = await git(
        ['ls-files', '--others', '--ignored', '--exclude-standard', '-z'],
        cwd,
      );
      for (const path of lines(ignored)) {
        state[path] = fingerprintOf(join(cwd, path));
      }
      const commonDir = await commonDirOf(cwd);
      for (const file of entriesUnder(join(commonDir, HOOKS_DIR))) {
        state[gitPathOf(commonDir, file)] = gitFileFingerprintOf(file);
      }
      const config = lines(
        await git(['config', '--local', '--list', '-z'], cwd),
      ).filter((entry) => !entry.startsWith(OTHER_BRANCHES_CONFIG));
      state[CONFIG_PATH] = createHash('sha256')
        .update(config.join('\0'))
        .digest('hex');
      const head = await process.run(
        GIT,
        ['symbolic-ref', '--quiet', 'HEAD'],
        cwd,
      );
      const headRef = head.exitCode === 0 ? head.stdout.trim() : 'HEAD';
      // Only this worktree's branch: other linked worktrees move their own refs during the same window.
      state[`${GIT_PREFIX}${headRef}`] = (
        await git(['rev-parse', 'HEAD'], cwd)
      ).trim();
      const indexFile = resolve(
        cwd,
        (await git(['rev-parse', '--git-path', INDEX_FILE], cwd)).trim(),
      );
      const index = await git(['ls-files', '--stage', '-z'], cwd);
      state[gitPathOf(commonDir, indexFile)] = createHash('sha256')
        .update(index)
        .digest('hex');
      return state;
    },
    gitFilesBackup: async (cwd) => {
      const commonDir = await commonDirOf(cwd);
      return Object.fromEntries(
        gitFilesOf(commonDir).map((file) => [
          gitPathOf(commonDir, file),
          {
            content: readFileSync(file),
            mode: statSync(file).mode & PERMISSION_BITS,
          },
        ]),
      );
    },
    writeGitFile: async (cwd, path, file) => {
      const target = join(
        await commonDirOf(cwd),
        path.slice(GIT_PREFIX.length),
      );
      if (file === null) {
        await rm(target, { force: true });
        return;
      }
      await mkdir(dirname(target), { recursive: true });
      const content =
        path === CONFIG_PATH
          ? configWithCurrentBranches(
              file.content,
              existsSync(target) ? readFileSync(target, 'utf8') : '',
            )
          : file.content;
      await writeFile(target, content);
      await chmod(target, file.mode);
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
    commitsSince: async (cwd, sha) => {
      const shas = (await git(['rev-list', '--reverse', `${sha}..HEAD`], cwd))
        .split('\n')
        .filter(Boolean);
      const diffFlags = [
        '--no-commit-id',
        '-r',
        '-m',
        '--root',
        '--no-color',
        '--no-ext-diff',
        '--no-textconv',
        '--text',
      ];
      return Promise.all(
        shas.map(async (commit) => {
          const message = await git(['log', '-1', '--format=%B', commit], cwd);
          const names = await git(
            ['diff-tree', ...diffFlags, '--name-only', '-z', commit],
            cwd,
          );
          const patch = await git(
            ['diff-tree', ...diffFlags, '-p', '--unified=0', commit],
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
      await rm(path, { recursive: true, force: true });
      await git(['worktree', 'prune'], repoRoot);
    },
    deleteBranch: async (repoRoot, branch) => {
      if ((await git(['branch', '--list', branch], repoRoot)).trim() === '') {
        return;
      }
      await git(['branch', '-D', branch], repoRoot);
    },
    excludeLocally: async (worktree, pattern) => {
      await addInfoExclude(process, worktree, pattern);
    },
    // `--no-verify`: the Line's quality gate runs the repo's checks itself.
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
    // `clean` never takes `-x`: ignored `.cell/` files must survive a discard.
    resetHard: async (cwd, sha) => {
      await git(['reset', '--hard', sha], cwd);
    },
    discardChanges: async (cwd) => {
      await git(['reset', '--hard', 'HEAD'], cwd);
      await git(['clean', '-fd'], cwd);
    },
    hasCommit: async (cwd, sha) =>
      (await process.run(GIT, ['cat-file', '-e', `${sha}^{commit}`], cwd))
        .exitCode === 0,
  };
};
