import { join } from 'node:path';
import { memoryProblemsOf } from '../domain/memory.ts';
import { CELL_DIR, decisionsDirOf } from '@repo/line/runtime-paths';
import type { RepoManifest } from '@repo/line/manifest';
import { validateRoleGuards } from '../domain/role.ts';
import type { RoleDefinition, RoleGuardSnapshot } from '../domain/role.ts';
import type {
  GitFileBackup,
  GitPort,
  WorkspaceState,
} from '../ports/git.port.ts';
import type { JobContext, Workspace } from './context.ts';
import { readIfPresent } from './context.ts';

const CELL_PREFIX = `${CELL_DIR}/`;
const GIT_PREFIX = '.git/';
const HOOKS_PREFIX = `${GIT_PREFIX}hooks/`;

export type GuardTarget = {
  role: RoleDefinition;
  workspace: Workspace;
  stationDir: string;
  permission: 'read' | 'write';
  /** HEAD when the station started: changes are measured from here */
  startSha: string;
  /** ignored files and `.git/` state when the station started: only differences count as changes */
  baseline: WorkspaceState;
  /** `.git/config` and hooks when the station started: a read-only station gets them back from here */
  gitBackup: GitFileBackup;
};

export type GuardJob = Pick<JobContext, 'fs' | 'git'> & {
  manifest: Pick<RepoManifest, 'memory'>;
};

const stateChangesOf = (
  before: WorkspaceState,
  after: WorkspaceState,
): string[] =>
  [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(
    (path) => before[path] !== after[path] && !path.startsWith(CELL_PREFIX),
  );

const changedSinceStart = async (
  job: GuardJob,
  { workspace, startSha, baseline }: GuardTarget,
): Promise<{ changedPaths: string[]; ignoredPaths: string[] }> => {
  const tracked = await job.git.changedPaths(workspace.path, startSha);
  const trackedSet = new Set(tracked);
  const stateChanges = stateChangesOf(
    baseline,
    await job.git.workspaceState(workspace.path),
  );
  return {
    changedPaths: [...new Set([...tracked, ...stateChanges])].sort(),
    ignoredPaths: stateChanges.filter(
      (path) => !path.startsWith(GIT_PREFIX) && !trackedSet.has(path),
    ),
  };
};

const memoryViolations = async (
  job: GuardJob,
  workspace: Workspace,
  changedPaths: readonly string[],
): Promise<string[]> => {
  const { memory } = job.manifest;
  const changed = changedPaths.filter((path) => path.startsWith(`${memory}/`));
  if (changed.length === 0) return [];
  const problems = await memoryProblemsOf(job.fs, workspace.path, memory);
  // A station adding only a decision cannot fix other pages, so it answers for its own files.
  const decisionsOnly = changed.every((path) =>
    path.startsWith(`${decisionsDirOf(memory)}/`),
  );
  // Otherwise every page is checked: a removed file can break pages nobody edited.
  return decisionsOnly
    ? problems.filter((problem) =>
        changed.some((path) => problem.endsWith(`in ${path}`)),
      )
    : problems;
};

export const readOutputs = async (
  job: Pick<JobContext, 'fs'>,
  { role, stationDir }: GuardTarget,
): Promise<RoleGuardSnapshot['outputs']> =>
  Object.fromEntries(
    await Promise.all(
      Object.values(role.config.outputs).map(async ({ file }) => [
        file,
        await readIfPresent(job.fs, join(stationDir, file)),
      ]),
    ),
  );

/** Live ROLE.md guards, checked against the worktree as it is now. */
export const guardViolations = async (
  job: GuardJob,
  target: GuardTarget,
): Promise<string[]> => {
  const { workspace, role } = target;
  const branch = await job.git.currentBranch(workspace.path);
  const { changedPaths, ignoredPaths } = await changedSinceStart(job, target);
  const violations = [
    ...validateRoleGuards(
      role,
      {
        changedPaths,
        ignoredPaths,
        orderPaths: await job.git.changedPaths(
          workspace.path,
          workspace.baseSha,
        ),
        outputs: await readOutputs(job, target),
      },
      target.permission,
    ),
    ...(await memoryViolations(job, workspace, changedPaths)),
  ];
  return branch === workspace.branch
    ? violations
    : [
        `the worktree must stay on branch ${workspace.branch}, found ${branch}`,
        ...violations,
      ];
};

/** What a station must leave as it found it, taken before its agent starts. */
export const snapshotOf = async (
  git: Pick<GitPort, 'workspaceState' | 'gitFilesBackup'>,
  path: string,
): Promise<Pick<GuardTarget, 'baseline' | 'gitBackup'>> => ({
  baseline: await git.workspaceState(path),
  gitBackup: await git.gitFilesBackup(path),
});

/**
 * Puts a read-only station's worktree back, whatever the agent did to it.
 * Pre-existing ignored files it edited or deleted are not restored: backing up
 * all of `node_modules` is too costly, so those stay a guard violation instead.
 */
export const restoreWorktree = async (
  job: GuardJob,
  { workspace, startSha, baseline, gitBackup }: GuardTarget,
): Promise<void> => {
  await job.git.resetHard(workspace.path, startSha);
  await job.git.discardChanges(workspace.path);
  const state = await job.git.workspaceState(workspace.path);
  for (const [path, file] of Object.entries(gitBackup)) {
    if (state[path] !== baseline[path]) {
      await job.git.writeGitFile(workspace.path, path, file);
    }
  }
  for (const path of Object.keys(state)) {
    if (path.startsWith(CELL_PREFIX) || Object.hasOwn(baseline, path)) {
      continue;
    }
    if (path.startsWith(HOOKS_PREFIX)) {
      await job.git.writeGitFile(workspace.path, path, null);
    } else if (!path.startsWith(GIT_PREFIX)) {
      await job.fs.remove(join(workspace.path, path));
    }
  }
};
