import { join } from 'node:path';
import type { Evidence } from '@repo/contracts/orders.contract';
import type { JobOutcome } from '@repo/contracts/jobs.contract';
import type { Section } from '../domain/description.ts';
import { outgoingFindings } from '../domain/outgoing.ts';
import type { OutgoingText } from '../domain/outgoing.ts';
import {
  decisionOf,
  deliverySections,
  escalationSections,
  prTitleOf,
} from '../domain/pr-body.ts';
import type { AuditRun, DecisionEntry, StationRow } from '../domain/pr-body.ts';
import type { ForgeResult } from '../ports/forge.port.ts';
import { operatorOf } from '@repo/line/line';
import { DECISIONS_DIR } from '@repo/line/runtime-paths';
import { describeFindings } from '@repo/line/secrets';
import { isSideStation } from '@repo/line/stations';
import type { JobContext, Workspace } from './context.ts';
import { readIfPresent, roleOf, stationDirOf } from './context.ts';
import { JUDGE_PROFILE } from './station-operator.ts';
import type { StationRun } from './station-operator.ts';
import {
  ensureWorktree,
  recordReplaceable,
  removeWorktree,
  replacedBy,
} from './worktree.ts';

const ANDON_TITLE_PREFIX = 'genba andon:';

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** Reads a delivery source written as `<station>.<output>`. */
const sourceOf = async (
  job: JobContext,
  workspace: Workspace,
  reference: string,
): Promise<string> => {
  const [stationId = '', output = ''] = reference.split('.');
  const station = job.line.stations.find((entry) => entry.id === stationId);
  const file =
    station?.kind === 'operator'
      ? (await roleOf(job, operatorOf(job.line, station).profile)).config
          .outputs[output]?.file
      : undefined;
  if (file === undefined) return '';
  const path = join(stationDirOf(workspace, stationId), file);
  return (await readIfPresent(job.fs, path)) ?? '';
};

const changesOf = (commitText: string): string =>
  commitText.trim().split('\n').slice(1).join('\n').trim();

const textsOf = (sections: readonly Section[]): string =>
  sections.map((section) => section.text).join('\n');

const decisionsOf = async (
  job: JobContext,
  workspace: Workspace,
): Promise<DecisionEntry[]> => {
  const added = await job.git.addedPaths(
    workspace.path,
    workspace.baseSha,
    DECISIONS_DIR,
  );
  return Promise.all(
    added.map(async (path) =>
      decisionOf(
        path,
        (await readIfPresent(job.fs, join(workspace.path, path))) ?? '',
      ),
    ),
  );
};

const auditOf = async (
  job: JobContext,
  workspace: Workspace,
  evidence: readonly Evidence[],
): Promise<AuditRun | null> => {
  const judge = job.line.stations.find(
    (station) =>
      station.kind === 'operator' &&
      operatorOf(job.line, station).profile === JUDGE_PROFILE,
  );
  if (judge === undefined) return null;
  const verdict = evidence.find((entry) => entry.kind === 'audit');
  if (verdict === undefined) return null;
  return {
    commit: verdict.commit,
    output: await sourceOf(job, workspace, `${judge.id}.audit`),
  };
};

const stationRowsOf = (job: JobContext): StationRow[] =>
  job.assignment.steps
    .filter(
      (step) =>
        step.attemptsUsed > 0 &&
        !isSideStation(step.stationId) &&
        step.stationId !== job.assignment.job.stationId,
    )
    .map(({ stationId, status, attemptsUsed }) => ({
      stationId,
      status,
      attemptsUsed,
    }));

const pushBranch = async (
  job: JobContext,
  workspace: Workspace,
): Promise<void> => {
  await job.git.push(
    workspace.path,
    workspace.branch,
    await replacedBy(job, workspace.path),
  );
  await recordReplaceable(
    job,
    workspace.path,
    await job.git.headSha(workspace.path),
  );
};

export const runDeliverStation = async (
  job: JobContext,
  workspace: Workspace,
): Promise<StationRun> => {
  const { order, steps } = job.assignment;
  if (
    (await job.git.commitCountSince(workspace.path, workspace.baseSha)) === 0
  ) {
    return {
      outcome: { kind: 'failed', feedback: 'there is no commit to deliver' },
    };
  }
  if (job.line.deliver.requireAdr) {
    const added = await job.git.addedPaths(
      workspace.path,
      workspace.baseSha,
      DECISIONS_DIR,
    );
    if (added.length !== 1) {
      return {
        outcome: {
          kind: 'failed',
          feedback: `requireAdr needs exactly one new ${DECISIONS_DIR}/ entry, found ${added.length}`,
        },
      };
    }
  }
  const commitText = await sourceOf(job, workspace, job.line.deliver.commit);
  const title = prTitleOf(commitText, order.title);
  const evidence = steps.flatMap((step) => step.evidence ?? []);
  const sections = deliverySections({
    title: order.title,
    objective: order.body,
    changes: changesOf(commitText),
    decisions: await decisionsOf(job, workspace),
    report: await sourceOf(job, workspace, job.line.deliver.report),
    checks: evidence
      .filter((entry) => entry.kind === 'check')
      .map(({ name, commit }) => ({ command: name, commit })),
    audit: await auditOf(job, workspace, evidence),
    stations: stationRowsOf(job),
  });
  const texts: OutgoingText[] = [
    { location: 'PR title', text: title },
    { location: 'PR body', text: textsOf(sections) },
  ];
  const findings = outgoingFindings(
    await job.git.commitsSince(workspace.path, workspace.baseSha),
    texts,
  );
  if (findings.length > 0) {
    return {
      outcome: {
        kind: 'env_error',
        detail: `secret found, nothing pushed: ${describeFindings(findings)}`,
      },
    };
  }
  await job.note('push', workspace.branch);
  await pushBranch(job, workspace);
  let published: ForgeResult | undefined;
  if (job.line.deliver.to === 'new-pr') {
    published = await job.forgeOf(job.manifest).publishPr({
      cwd: workspace.path,
      branch: workspace.branch,
      baseBranch: workspace.baseBranch,
      title,
      body: sections,
      draft: false,
    });
  }
  // The branch is pushed, so a leftover directory must not fail the delivery.
  await removeWorktree(job, workspace).catch(() => undefined);
  const warning = published?.warnings.join('; ');
  return {
    outcome: {
      kind: 'passed',
      prUrl: published?.url,
      prNumber: published?.number,
      ...(warning ? { warning } : {}),
    },
  };
};

/**
 * Hands a stuck order to a human: WIP draft PR plus `genba:andon` issue.
 * Forge failures never fail the escalation; they come back as a warning.
 * A secret in anything outgoing stops the push, the PR and the issue.
 */
export const runEscalation = async (job: JobContext): Promise<StationRun> => {
  const { order, incident } = job.assignment;
  const forge = job.forgeOf(job.manifest);
  const warnings: string[] = [];
  const facts = {
    slug: order.slug,
    title: order.title,
    objective: order.body,
    reason: incident?.reason ?? null,
    stationId: incident?.stationId ?? null,
    summary: incident?.summary ?? '',
    diagnosis: incident?.diagnosis ?? null,
    draftPrUrl: null,
  };
  const title = `chore(genba): WIP ${order.title}`;
  const issueTitle = `${ANDON_TITLE_PREFIX} ${order.title}`;
  const body = escalationSections(facts);
  const stop = (warning: string): StationRun => ({
    outcome: {
      kind: 'escalated',
      issueUrl: null,
      draftPrUrl: null,
      warning,
    },
  });
  let draftPrUrl: string | null = null;
  try {
    const workspace = await ensureWorktree(job);
    const message = `chore(genba): work in progress on ${order.slug}`;
    if (!(await job.git.isClean(workspace.path))) {
      await job.git.commitAll(workspace.path, message);
    }
    // A pull request needs at least one commit.
    if (
      (await job.git.commitCountSince(workspace.path, workspace.baseSha)) === 0
    ) {
      await job.git.commitAll(workspace.path, message, { allowEmpty: true });
    }
    const findings = outgoingFindings(
      await job.git.commitsSince(workspace.path, workspace.baseSha),
      [
        { location: 'PR title', text: title },
        { location: 'PR body', text: textsOf(body) },
        { location: 'issue title', text: issueTitle },
        { location: 'issue body', text: textsOf(body) },
        // A secret in the report stops the whole order from publishing, WIP included.
        {
          location: 'Builder report',
          text: await sourceOf(job, workspace, job.line.deliver.report),
        },
      ],
    );
    if (findings.length > 0) {
      return stop(
        `secret found, nothing pushed or published: ${describeFindings(findings)}`,
      );
    }
    await pushBranch(job, workspace);
    const draft = await forge.publishPr({
      cwd: workspace.path,
      branch: workspace.branch,
      baseBranch: workspace.baseBranch,
      title,
      body,
      draft: true,
    });
    draftPrUrl = draft.url;
    warnings.push(...draft.warnings);
  } catch (error) {
    warnings.push(`draft PR failed: ${messageOf(error)}`);
  }
  let issueUrl: string | null = null;
  try {
    const issue = await forge.upsertAndonIssue({
      cwd: job.repoRoot,
      orderSlug: order.slug,
      title: issueTitle,
      body: escalationSections({ ...facts, draftPrUrl }),
    });
    issueUrl = issue.url;
    warnings.push(...issue.warnings);
  } catch (error) {
    warnings.push(`andon issue failed: ${messageOf(error)}`);
  }
  const outcome: JobOutcome = {
    kind: 'escalated',
    issueUrl,
    draftPrUrl,
    warning: warnings.length === 0 ? null : warnings.join('; '),
  };
  return { outcome };
};
