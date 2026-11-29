import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { EXIT } from '../../domain/exit-codes.ts';
import { blocksBody } from '@repo/cell/domain/description';
import { outgoingFindings } from '@repo/cell/domain/outgoing';
import { WORKTREES_DIR } from '@repo/line/runtime-paths';
import { describeFindings } from '@repo/line/secrets';
import type { CliDeps } from '../context.ts';
import { CliError, manifestOf, repoRootOf } from '../context.ts';

const ID_BYTES = 4;
const TEST_PR_TITLE = 'test(genba): test PR to delete';
const TEST_ISSUE_TITLE = 'test(genba): test issue to delete';

const testPrBodyOf = (branch: string): string =>
  `Smoke-test PR created by \`genba test pr\` to verify git author identity, push, and forge PR and issue updates.\n\nSafe to close and delete branch \`${branch}\`.`;

/**
 * Opens and updates a real PR and andon issue, because fakes cannot show what the installed forge CLI rejects.
 * Skips git hooks, cleans up locally, and leaves the PR and issue for the user to close.
 */
export const runTestPr = async (
  deps: CliDeps,
  { json }: { json: boolean },
): Promise<number> => {
  const root = await repoRootOf(deps);
  const manifest = await manifestOf(deps, root);
  if ((await deps.git.remoteUrl(root)) === null) {
    throw new CliError('origin remote is missing');
  }
  if (!(await deps.git.hasAuthorIdentity(root))) {
    throw new CliError(
      'git author identity is not configured (run git config --global user.name and user.email)',
    );
  }
  const id = randomBytes(ID_BYTES).toString('hex');
  const branch = `test/genba-${id}`;
  const worktree = join(root, WORKTREES_DIR, `test-genba-${id}`);
  await deps.git.excludeLocally(root, `${WORKTREES_DIR}/`);
  await deps.git.worktreeAdd(root, worktree, branch, manifest.git.baseBranch);
  try {
    const base = await deps.git.headSha(worktree);
    await deps.git.commitAll(worktree, TEST_PR_TITLE, { allowEmpty: true });
    const findings = outgoingFindings(
      await deps.git.commitsSince(worktree, base),
      [],
    );
    if (findings.length > 0) {
      throw new CliError(
        `secret found, nothing pushed: ${describeFindings(findings)}`,
      );
    }
    await deps.git.push(worktree, branch);
    const forge = deps.forgeOf(manifest);
    const sections = [{ heading: '', text: testPrBodyOf(branch) }];
    const spec = {
      cwd: worktree,
      branch,
      baseBranch: manifest.git.baseBranch,
      title: TEST_PR_TITLE,
      body: blocksBody(sections),
      draft: false,
    };
    const pr = await forge.publishPr(spec);
    // Printed first, so a failing update still tells the user what to close.
    deps.err(`opened ${pr.url} (branch ${branch})`);
    const updated = await forge.publishPr({
      ...spec,
      title: `${TEST_PR_TITLE} (updated)`,
      draft: true,
    });
    const andon = {
      cwd: worktree,
      orderSlug: `test-genba-${id}`,
      title: TEST_ISSUE_TITLE,
      body: sections,
    };
    const issue = await forge.upsertAndonIssue(andon);
    deps.err(`opened ${issue.url}`);
    const reused = await forge.upsertAndonIssue({
      ...andon,
      title: `${TEST_ISSUE_TITLE} (updated)`,
    });
    for (const result of [pr, updated, issue, reused]) {
      for (const warning of result.warnings) deps.err(warning);
    }
    if (updated.number !== pr.number || reused.number !== issue.number) {
      throw new CliError('an update opened a duplicate: close both copies');
    }
    deps.out(
      json
        ? JSON.stringify(
            {
              url: pr.url,
              number: pr.number,
              issueUrl: issue.url,
              branch,
              title: TEST_PR_TITLE,
            },
            null,
            2,
          )
        : `updated ${pr.url} and ${issue.url}: close both, delete branch ${branch}`,
    );
    return EXIT.ok;
  } finally {
    await deps.git.worktreeRemove(root, worktree).catch(() => undefined);
    await deps.git.deleteBranch(root, branch).catch(() => undefined);
  }
};
