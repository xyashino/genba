import {
  chmod,
  lstat,
  mkdir,
  readdir,
  readFile,
  readlink,
  rm,
  rmdir,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { CELL_DIR } from '@repo/line/runtime-paths';
import type { GitPort } from '../ports/git.port.ts';

const MAX_BACKUP_FILE_BYTES = 1_048_576;
const MAX_BACKUP_TOTAL_BYTES = 16 * 1_048_576;
const MAX_NODE_MODULES_BACKUP_FILES = 100;
const NODE_MODULES_PREFIX = 'node_modules/';

type IgnoredEntry = {
  size: number;
  mtimeMs: number;
  mode: number;
  symlinkTarget?: string;
  content?: Buffer;
};

type GitFileEntry = {
  absPath: string;
  guardPath: string;
  content: Buffer;
  mode: number;
};

export type WorktreeSnapshot = {
  gitDir: string;
  gitCommonDir: string;
  headRef: string;
  ignored: Map<string, IgnoredEntry>;
  gitFiles: Map<string, GitFileEntry>;
  refs: Map<string, string>;
};

const toPosix = (path: string): string => path.replaceAll('\\', '/');

const isCellPath = (path: string): boolean =>
  path === CELL_DIR || path.startsWith(`${CELL_DIR}/`);

const isNodeModulesPath = (path: string): boolean =>
  path === 'node_modules' || path.startsWith(NODE_MODULES_PREFIX);

const readIfExists = async (
  path: string,
): Promise<{ content: Buffer; mode: number } | null> => {
  try {
    const st = await lstat(path);
    if (!st.isFile()) return null;
    return { content: await readFile(path), mode: st.mode & 0o777 };
  } catch {
    return null;
  }
};

const walkFiles = async (dir: string): Promise<string[]> => {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const files: string[] = [];
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await walkFiles(full)));
    } else if (entry.isFile()) {
      files.push(full);
    }
  }
  return files;
};

const collectGitFiles = async (
  workspacePath: string,
  gitDir: string,
  gitCommonDir: string,
): Promise<Map<string, GitFileEntry>> => {
  const result = new Map<string, GitFileEntry>();
  const add = async (absPath: string, guardPath: string): Promise<void> => {
    const data = await readIfExists(absPath);
    if (data !== null) {
      result.set(absPath, { absPath, guardPath, ...data });
    }
  };
  await add(join(workspacePath, '.git'), '.git');
  await add(join(gitCommonDir, 'config'), '.git/config');
  await add(join(gitCommonDir, 'info', 'exclude'), '.git/info/exclude');
  const commonHooksDir = join(gitCommonDir, 'hooks');
  for (const file of await walkFiles(commonHooksDir)) {
    await add(file, `.git/hooks/${toPosix(relative(commonHooksDir, file))}`);
  }
  if (resolve(gitDir) !== resolve(gitCommonDir)) {
    await add(join(gitDir, 'config'), '.git/config');
    await add(join(gitDir, 'config.worktree'), '.git/config.worktree');
    await add(join(gitDir, 'info', 'exclude'), '.git/info/exclude');
    const worktreeHooksDir = join(gitDir, 'hooks');
    for (const file of await walkFiles(worktreeHooksDir)) {
      await add(
        file,
        `.git/hooks/${toPosix(relative(worktreeHooksDir, file))}`,
      );
    }
  }
  return result;
};

const collectIgnored = async (
  git: GitPort,
  workspacePath: string,
  backupContent: boolean,
): Promise<Map<string, IgnoredEntry>> => {
  const paths = (await git.ignoredPaths(workspacePath)).filter(
    (path) => !isCellPath(path),
  );
  const nodeModulesCount = paths.filter(isNodeModulesPath).length;
  const backupNodeModules = nodeModulesCount <= MAX_NODE_MODULES_BACKUP_FILES;
  const result = new Map<string, IgnoredEntry>();
  let totalBackedUp = 0;

  for (const rel of paths) {
    const abs = join(workspacePath, rel);
    let st;
    try {
      st = await lstat(abs);
    } catch {
      continue;
    }
    if (st.isSymbolicLink()) {
      try {
        result.set(rel, {
          size: st.size,
          mtimeMs: st.mtimeMs,
          mode: st.mode & 0o777,
          symlinkTarget: await readlink(abs),
        });
      } catch {
        continue;
      }
      continue;
    }
    if (!st.isFile()) continue;
    const entry: IgnoredEntry = {
      size: st.size,
      mtimeMs: st.mtimeMs,
      mode: st.mode & 0o777,
    };
    const canBackup =
      backupContent &&
      st.size <= MAX_BACKUP_FILE_BYTES &&
      totalBackedUp + st.size <= MAX_BACKUP_TOTAL_BYTES &&
      (!isNodeModulesPath(rel) || backupNodeModules);
    if (canBackup) {
      try {
        entry.content = await readFile(abs);
        totalBackedUp += entry.content.length;
      } catch {
        // Ignore unreadable files during snapshot.
      }
    }
    result.set(rel, entry);
  }
  return result;
};

const otherWorktreeBranchesOf = async (
  git: GitPort,
  workspacePath: string,
): Promise<Set<string>> => {
  const current = resolve(workspacePath);
  const entries = await git.worktreeBranches(workspacePath);
  const branches = new Set<string>();
  for (const entry of entries) {
    if (resolve(entry.path) !== current && entry.branch !== null) {
      branches.add(entry.branch);
    }
  }
  return branches;
};

const ignoredChanged = (prev: IgnoredEntry, next: IgnoredEntry): boolean =>
  prev.size !== next.size ||
  prev.mtimeMs !== next.mtimeMs ||
  prev.mode !== next.mode ||
  prev.symlinkTarget !== next.symlinkTarget;

const pruneEmptyParents = async (
  filePath: string,
  stopAt: string,
): Promise<void> => {
  let dir = dirname(filePath);
  const root = resolve(stopAt);
  while (resolve(dir) !== root && resolve(dir).startsWith(`${root}/`)) {
    try {
      await rmdir(dir);
    } catch {
      break;
    }
    dir = dirname(dir);
  }
};

export const captureWorktreeSnapshot = async (
  git: GitPort,
  workspacePath: string,
  branch: string,
  permission: 'read' | 'write',
): Promise<WorktreeSnapshot> => {
  const { gitDir, gitCommonDir } = await git.gitDirs(workspacePath);
  const excluded = await otherWorktreeBranchesOf(git, workspacePath);
  const allRefs = await git.listRefs(workspacePath);
  const refs = new Map<string, string>();
  for (const [ref, sha] of Object.entries(allRefs)) {
    if (!excluded.has(ref)) refs.set(ref, sha);
  }
  return {
    gitDir,
    gitCommonDir,
    headRef: `refs/heads/${branch}`,
    ignored: await collectIgnored(git, workspacePath, permission === 'read'),
    gitFiles: await collectGitFiles(workspacePath, gitDir, gitCommonDir),
    refs,
  };
};

export const diffWorktreeSnapshot = async (
  git: GitPort,
  workspacePath: string,
  snapshot: WorktreeSnapshot,
  permission: 'read' | 'write',
): Promise<string[]> => {
  const changed = new Set<string>();

  const currentIgnored = await collectIgnored(git, workspacePath, false);
  for (const [path, entry] of currentIgnored) {
    const prev = snapshot.ignored.get(path);
    if (prev === undefined || ignoredChanged(prev, entry)) {
      changed.add(path);
    }
  }
  for (const path of snapshot.ignored.keys()) {
    if (!currentIgnored.has(path)) {
      changed.add(path);
    }
  }

  const currentGitFiles = await collectGitFiles(
    workspacePath,
    snapshot.gitDir,
    snapshot.gitCommonDir,
  );
  for (const [absPath, entry] of currentGitFiles) {
    const prev = snapshot.gitFiles.get(absPath);
    if (
      prev === undefined ||
      prev.mode !== entry.mode ||
      !prev.content.equals(entry.content)
    ) {
      changed.add(entry.guardPath);
    }
  }
  for (const [absPath, prev] of snapshot.gitFiles) {
    if (!currentGitFiles.has(absPath)) {
      changed.add(prev.guardPath);
    }
  }

  const excluded = await otherWorktreeBranchesOf(git, workspacePath);
  const currentRefs = await git.listRefs(workspacePath);
  for (const [ref, sha] of Object.entries(currentRefs)) {
    if (excluded.has(ref)) continue;
    if (permission === 'write' && ref === snapshot.headRef) continue;
    if (snapshot.refs.get(ref) !== sha) {
      changed.add(`.git/${ref}`);
    }
  }
  for (const ref of snapshot.refs.keys()) {
    if (excluded.has(ref)) continue;
    if (permission === 'write' && ref === snapshot.headRef) continue;
    if (!(ref in currentRefs)) {
      changed.add(`.git/${ref}`);
    }
  }

  return [...changed].sort();
};

export const restoreWorktreeFromSnapshot = async (
  git: GitPort,
  workspacePath: string,
  snapshot: WorktreeSnapshot,
): Promise<void> => {
  const currentGitFiles = await collectGitFiles(
    workspacePath,
    snapshot.gitDir,
    snapshot.gitCommonDir,
  );
  for (const absPath of currentGitFiles.keys()) {
    if (!snapshot.gitFiles.has(absPath)) {
      await rm(absPath, { force: true });
    }
  }
  for (const [absPath, prev] of snapshot.gitFiles) {
    const current = currentGitFiles.get(absPath);
    if (
      current === undefined ||
      current.mode !== prev.mode ||
      !current.content.equals(prev.content)
    ) {
      await mkdir(dirname(absPath), { recursive: true });
      await writeFile(absPath, prev.content, { mode: prev.mode });
      await chmod(absPath, prev.mode);
    }
  }

  const excluded = await otherWorktreeBranchesOf(git, workspacePath);
  const currentRefs = await git.listRefs(workspacePath);
  for (const ref of Object.keys(currentRefs)) {
    if (excluded.has(ref) || ref === snapshot.headRef) continue;
    if (!snapshot.refs.has(ref)) {
      await git.updateRef(workspacePath, ref, null);
    }
  }
  for (const [ref, sha] of snapshot.refs) {
    if (excluded.has(ref)) continue;
    if (currentRefs[ref] !== sha) {
      await git.updateRef(workspacePath, ref, sha);
    }
  }

  const currentIgnored = await collectIgnored(git, workspacePath, false);
  for (const rel of currentIgnored.keys()) {
    if (!snapshot.ignored.has(rel)) {
      const abs = join(workspacePath, rel);
      await rm(abs, { force: true });
      await pruneEmptyParents(abs, workspacePath);
    }
  }
  for (const [rel, prev] of snapshot.ignored) {
    const current = currentIgnored.get(rel);
    if (current !== undefined && !ignoredChanged(prev, current)) continue;
    const abs = join(workspacePath, rel);
    if (prev.symlinkTarget !== undefined) {
      await rm(abs, { force: true });
      await mkdir(dirname(abs), { recursive: true });
      await symlink(prev.symlinkTarget, abs);
    } else if (prev.content !== undefined) {
      await mkdir(dirname(abs), { recursive: true });
      await writeFile(abs, prev.content, { mode: prev.mode });
      await chmod(abs, prev.mode);
    }
  }
};
