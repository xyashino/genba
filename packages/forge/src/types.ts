export type ForgeProvider = 'github' | 'gitlab';

export type PrOutcome = 'open' | 'merged' | 'closed';

export type PrMergeable = 'mergeable' | 'conflicting' | 'unknown';

export type PrInfo = {
  number: number;
  url: string;
  state: PrOutcome;
  headBranch: string;
  baseBranch: string;
  headSha: string;
  mergeable: PrMergeable;
};

export type RebaseOutcome = 'clean' | 'conflict';

export type AheadBehind = {
  ahead: number;
  behind: number;
};

export type CheckOutcome = 'passing' | 'failing' | 'pending';

export type PrCheck = { name: string; outcome: CheckOutcome };

export type AddedLine = { path: string; line: number; text: string };

export type DiffStat = {
  filesChanged: number;
  insertions: number;
  deletions: number;
};

export type CommitRecord = {
  sha: string;
  message: string;
  paths: string[];
  added: AddedLine[];
};

export type ForgeRef = { url: string; number: number };

export type ForgeResult = ForgeRef & {
  warnings: string[];
};

export type IssueLabel = { name: string; color: string; description?: string };

export type PublishPrSpec = {
  cwd: string;
  branch: string;
  baseBranch: string;
  title: string;
  /** managed text; whatever a person wrote outside the markers stays */
  body: string;
  draft: boolean;
  /** a title matching this was written by the caller, so a later publish may replace it */
  wipTitle?: RegExp;
  /** keep the existing PR title untouched when updating an open PR */
  preserveTitle?: boolean;
  /** created when missing and attached; label failures record warnings instead of failing delivery */
  labels?: IssueLabel[];
  /** removed from an open PR when present; label failures record warnings instead of failing delivery */
  removeLabels?: string[];
};

export type UpsertIssueSpec = {
  cwd: string;
  /** finds the issue again on later calls; hidden in its body */
  key: string;
  title: string;
  body: string;
  /** created when missing; a failure to create one does not stop the issue */
  labels?: IssueLabel[];
};

export type MarkerConfig = {
  prefix?: string;
  issueLabel?: string;
};

export type ForgeConfig = {
  provider?: ForgeProvider;
  host?: string;
  /** scrubs CLI stderr before it lands in a ForgeError */
  redact?: (text: string) => string;
  /** throws to stop a publish before any forge CLI call */
  beforePublish?: (
    spec: PublishPrSpec | UpsertIssueSpec,
  ) => void | Promise<void>;
  markers?: MarkerConfig;
};

export type GitClient = {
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
  worktreeAttach(repoRoot: string, path: string, branch: string): Promise<void>;
  worktreeRemove(repoRoot: string, path: string): Promise<void>;
  deleteBranch(repoRoot: string, branch: string): Promise<void>;
  excludeLocally(worktree: string, pattern: string): Promise<void>;
  commit(cwd: string, paths: readonly string[], message: string): Promise<void>;
  commitAll(
    cwd: string,
    message: string,
    options?: { allowEmpty?: boolean; amend?: boolean },
  ): Promise<void>;
  /** deletes and commits `path` when it is tracked; false when it is not */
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
  branchHead(repoRoot: string, branch: string): Promise<string | null>;
  fetch(cwd: string, ref: string): Promise<void>;
  rebase(cwd: string, onto: string): Promise<RebaseOutcome>;
  rebaseAbort(cwd: string): Promise<void>;
  isRebaseInProgress(cwd: string): Promise<boolean>;
  aheadBehind(cwd: string, base: string, head: string): Promise<AheadBehind>;
};

export type RemoteForgeClient = {
  publishPr(spec: PublishPrSpec): Promise<ForgeResult>;
  upsertIssue(spec: UpsertIssueSpec): Promise<ForgeResult>;
  getPrStatus(cwd: string, prNumber: number): Promise<PrOutcome>;
  getPrInfo(cwd: string, prNumber: number): Promise<PrInfo>;
  getPrChecks(cwd: string, prNumber: number): Promise<PrCheck[]>;
  checkAuth(cwd: string): Promise<boolean>;
};

export type ForgeClient = GitClient & RemoteForgeClient;

export class ForgeError extends Error {}
