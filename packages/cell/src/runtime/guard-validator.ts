import { join, relative } from 'node:path';
import { brokenWikiLinks } from '@repo/line/wiki';
import { validateRoleGuards } from '../domain/role.ts';
import type { RoleDefinition, RoleGuardSnapshot } from '../domain/role.ts';
import type { JobContext, Workspace } from './context.ts';
import { readIfPresent } from './context.ts';

export type GuardTarget = {
  role: RoleDefinition;
  workspace: Workspace;
  stationDir: string;
  permission: 'read' | 'write';
  /** HEAD when the station started: changes are measured from here */
  startSha: string;
};

const wikiLinkViolations = async (
  job: JobContext,
  workspace: Workspace,
  changedPaths: readonly string[],
): Promise<string[]> => {
  const wikiPrefix = `${job.manifest.wiki}/`;
  const changedWiki = changedPaths.filter(
    (path) => path.startsWith(wikiPrefix) && path.endsWith('.md'),
  );
  if (changedWiki.length === 0) return [];
  const allWiki = (
    await job.fs.filesAt(join(workspace.path, job.manifest.wiki))
  )
    .filter((file) => file.endsWith('.md'))
    .map((file) => relative(workspace.path, file).replaceAll('\\', '/'));
  const known = new Set(allWiki);
  const violations: string[] = [];
  for (const path of changedWiki) {
    const text = await readIfPresent(job.fs, join(workspace.path, path));
    if (text === undefined) continue;
    for (const target of brokenWikiLinks(
      path,
      text,
      job.manifest.wiki,
      known,
    )) {
      violations.push(`broken wiki link "${target}" in ${path}`);
    }
  }
  return violations;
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

/** Live ROLE.md guards, checked against the worktree as it is now. */
export const guardViolations = async (
  job: JobContext,
  target: GuardTarget,
): Promise<string[]> => {
  const { workspace, startSha, role } = target;
  const branch = await job.git.currentBranch(workspace.path);
  const changedPaths = await job.git.changedPaths(workspace.path, startSha);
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
    ...(await wikiLinkViolations(job, workspace, changedPaths)),
  ];
  return branch === workspace.branch
    ? violations
    : [
        `the worktree must stay on branch ${workspace.branch}, found ${branch}`,
        ...violations,
      ];
};

/** Puts a read-only station's worktree back, whatever the agent did to it. */
export const restoreWorktree = async (
  job: JobContext,
  { workspace, startSha }: GuardTarget,
): Promise<void> => {
  await job.git.resetHard(workspace.path, startSha);
  await job.git.discardChanges(workspace.path);
};
