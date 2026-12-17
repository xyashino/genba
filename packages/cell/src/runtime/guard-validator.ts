import { join } from 'node:path';
import { memoryProblemsOf } from '../domain/memory.ts';
import { decisionsDirOf } from '@repo/line/runtime-paths';
import { validateRoleGuards } from '../domain/role.ts';
import type { RoleDefinition, RoleGuardSnapshot } from '../domain/role.ts';
import type { JobContext, Workspace } from './context.ts';
import { readIfPresent } from './context.ts';
import {
  diffWorktreeSnapshot,
  restoreWorktreeFromSnapshot,
  type WorktreeSnapshot,
} from './worktree-snapshot.ts';

export type GuardTarget = {
  role: RoleDefinition;
  workspace: Workspace;
  stationDir: string;
  permission: 'read' | 'write';
  /** HEAD when the station started: changes are measured from here */
  startSha: string;
  snapshot?: WorktreeSnapshot;
};

const memoryViolations = async (
  job: JobContext,
  workspace: Workspace,
  changedPaths: readonly string[],
): Promise<string[]> => {
  const { memory } = job.manifest;
  if (!memory.enabled) return [];
  const changed = changedPaths.filter((path) =>
    path.startsWith(`${memory.dir}/`),
  );
  if (changed.length === 0) return [];
  const problems = await memoryProblemsOf(job.fs, workspace.path, memory.dir);
  // A station adding only a decision cannot fix other pages, so it answers for its own files.
  const decisionsOnly = changed.every((path) =>
    path.startsWith(`${decisionsDirOf(memory.dir)}/`),
  );
  // Otherwise every page is checked: a removed file can break pages nobody edited.
  return decisionsOnly
    ? problems.filter((problem) =>
        changed.some((path) => problem.endsWith(`in ${path}`)),
      )
    : problems;
};

export const readOutputs = async (
  job: JobContext,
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

export const guardViolations = async (
  job: JobContext,
  target: GuardTarget,
): Promise<string[]> => {
  const { workspace, startSha, role, snapshot, permission } = target;
  const branch = await job.git.currentBranch(workspace.path);
  const gitChanged = await job.git.changedPaths(workspace.path, startSha);
  const snapshotChanged =
    snapshot === undefined
      ? []
      : await diffWorktreeSnapshot(
          job.git,
          workspace.path,
          snapshot,
          permission,
        );
  const changedPaths = [...new Set([...gitChanged, ...snapshotChanged])].sort();
  const violations = [
    ...validateRoleGuards(
      role,
      {
        changedPaths,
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

export const restoreWorktree = async (
  job: JobContext,
  { workspace, startSha, snapshot }: GuardTarget,
): Promise<void> => {
  if ((await job.git.currentBranch(workspace.path)) !== workspace.branch) {
    await job.git.setHead(workspace.path, workspace.branch);
  }
  await job.git.resetHard(workspace.path, startSha);
  await job.git.discardChanges(workspace.path);
  if (snapshot !== undefined) {
    await restoreWorktreeFromSnapshot(job.git, workspace.path, snapshot);
  }
};
