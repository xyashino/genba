import type { ScannedLine } from '@repo/line/secrets';

/** One commit since a base: what it says and what it adds, whether or not a later commit removed it. */
export type CommitRecord = {
  sha: string;
  message: string;
  paths: string[];
  added: ScannedLine[];
};

/** Fingerprint per path: ignored files and the `.git/` state a station may not change. */
export type WorkspaceState = Readonly<Record<string, string>>;

/** A `.git/` file as it was at station start: its bytes and permission bits. */
export type GitFile = { content: Uint8Array; mode: number };

/** `.git/config` and `.git/hooks/*` keyed by `.git/` path, so a read station can put them back. */
export type GitFileBackup = Readonly<Record<string, GitFile>>;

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
  /** tracked changes since `sinceSha` (committed or not) plus untracked files */
  changedPaths(cwd: string, sinceSha: string): Promise<string[]>;
  /** ignored files, `.git/` config, hooks, the checked-out branch tip and index entries; compare two snapshots to find writes */
  workspaceState(cwd: string): Promise<WorkspaceState>;
  gitFilesBackup(cwd: string): Promise<GitFileBackup>;
  /** writes a `.git/` file back, or removes it when `file` is null; config keeps the current `branch.*` sections */
  writeGitFile(cwd: string, path: string, file: GitFile | null): Promise<void>;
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
  /** commit of a local branch, or null when there is none */
  branchHead(repoRoot: string, branch: string): Promise<string | null>;
  worktreeAttach(repoRoot: string, path: string, branch: string): Promise<void>;
};
