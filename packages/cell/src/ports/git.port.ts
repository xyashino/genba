import type { ScannedLine } from '@repo/line/secrets';

/** One commit since a base: what it says and what it adds, whether or not a later commit removed it. */
export type CommitRecord = {
  sha: string;
  message: string;
  paths: string[];
  added: ScannedLine[];
};

export type DiffStat = {
  filesChanged: number;
  insertions: number;
  deletions: number;
};

export type GitDirs = {
  gitDir: string;
  gitCommonDir: string;
};

export type WorktreeBranch = {
  path: string;
  branch: string | null;
};

export type GitPort = {
  currentBranch(cwd: string): Promise<string>;
  isClean(cwd: string): Promise<boolean>;
  status(cwd: string): Promise<string>;
  headSha(cwd: string): Promise<string>;
  hasCommit(cwd: string, sha: string): Promise<boolean>;
  remoteUrl(cwd: string): Promise<string | null>;
  hasRemoteBranch(cwd: string, branch: string): Promise<boolean>;
  hasAuthorIdentity(cwd: string): Promise<boolean>;
  worktreeAdd(
    repoRoot: string,
    path: string,
    branch: string,
    baseBranch: string,
  ): Promise<void>;
  worktreeRemove(repoRoot: string, path: string): Promise<void>;
  deleteBranch(repoRoot: string, branch: string): Promise<void>;
  excludeLocally(worktree: string, pattern: string): Promise<void>;
  commit(cwd: string, paths: readonly string[], message: string): Promise<void>;
  /** Deletes `path` and commits the deletion when it is tracked; false when it is not. */
  removeTracked(cwd: string, path: string, message: string): Promise<boolean>;
  /**
   * `replacing`: the commit this branch's new history discards. The remote branch is
   * overwritten only while it still points there, so commits pushed by others survive.
   */
  push(cwd: string, branch: string, replacing?: string): Promise<void>;
  resetHard(cwd: string, sha: string): Promise<void>;
  discardChanges(cwd: string): Promise<void>;
  /** the origin branch ref when it exists, else the local one */
  baseRef(cwd: string, baseBranch: string): Promise<string>;
  mergeBase(cwd: string, ref: string): Promise<string>;
  mergeBaseOf(cwd: string, left: string, right: string): Promise<string>;
  patchBetween(cwd: string, base: string, head: string): Promise<string>;
  statBetween(cwd: string, base: string, head: string): Promise<DiffStat>;
  /** tracked changes since `sinceSha` (committed or not) plus untracked files */
  changedPaths(cwd: string, sinceSha: string): Promise<string[]>;
  /** files committed since `sinceSha` that did not exist then, under `dir` */
  addedPaths(cwd: string, sinceSha: string, dir: string): Promise<string[]>;
  diffSince(cwd: string, sha: string): Promise<string>;
  commitCountSince(cwd: string, sha: string): Promise<number>;
  /** every commit in `sha..HEAD`, oldest first, with its full diff text */
  commitsSince(cwd: string, sha: string): Promise<CommitRecord[]>;
  commitAll(
    cwd: string,
    message: string,
    options?: { allowEmpty?: boolean; amend?: boolean },
  ): Promise<void>;
  branchHead(repoRoot: string, branch: string): Promise<string | null>;
  worktreeAttach(repoRoot: string, path: string, branch: string): Promise<void>;
  gitDirs(cwd: string): Promise<GitDirs>;
  ignoredPaths(cwd: string): Promise<string[]>;
  worktreeBranches(cwd: string): Promise<WorktreeBranch[]>;
  listRefs(cwd: string): Promise<Record<string, string>>;
  updateRef(cwd: string, ref: string, sha: string | null): Promise<void>;
  setHead(cwd: string, branch: string): Promise<void>;
};
