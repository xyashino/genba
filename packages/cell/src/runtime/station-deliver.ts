import { join } from 'node:path';
import type { Evidence } from '@repo/contracts/orders.contract';
import type { JobOutcome } from '@repo/contracts/jobs.contract';
import { blocksBody } from '../domain/description.ts';
import type { Section } from '../domain/description.ts';
import { outgoingFindings } from '../domain/outgoing.ts';
import type { OutgoingText } from '../domain/outgoing.ts';
import {
  decisionOf,
  deliverySections,
  escalationSections,
  prTitleOf,
  scrubLocalPaths,
} from '../domain/pr-body.ts';
import type {
  AgentRunRow,
  AuditRun,
  CompletedStation,
  DecisionEntry,
  StationRow,
} from '../domain/pr-body.ts';
import {
  DEFAULT_PR_TEMPLATE,
  templateProblemsOf,
} from '../domain/pr-template.ts';
import type { ForgeResult } from '../ports/forge.port.ts';
import type { CommitRecord } from '../ports/git.port.ts';
import { operatorOf } from '@repo/line/line';
import { isOnceCellId } from '@repo/line/cells';
import {
  decisionsDirOf,
  ORDERS_DIR,
  PR_TEMPLATE_PATH,
} from '@repo/line/runtime-paths';
import { describeFindings } from '@repo/line/secrets';
import { isSideStation } from '@repo/line/stations';
import type { JobContext, Workspace } from './context.ts';
import { deliversOf, readIfPresent, roleOf, stationDirOf } from './context.ts';
import { CHECKPOINT_FILE, JUDGE_PROFILE } from './station-operator.ts';
import type { StationRun } from './station-operator.ts';
import { runMemoryAutoUpdate } from './station-memory.ts';
import {
  ensureWorktree,
  recordReplaceable,
  removeWorktree,
  replacedBy,
} from './worktree.ts';

const ANDON_TITLE_PREFIX = 'genba andon:';
const REBASE_LABEL = {
  name: 'genba:rebase',
  color: '1D76DB',
  description: 'Automated rebase in progress or blocked',
};

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const isRebaseOrder = (job: JobContext): boolean =>
  job.assignment.order.line === 'rebase' ||
  job.assignment.order.slug.startsWith('rebase-pr-');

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

// Read from the repo root, never the order worktree, like lines and roles.
const templateOf = async (job: JobContext): Promise<string> =>
  (await readIfPresent(job.fs, join(job.repoRoot, PR_TEMPLATE_PATH))) ??
  DEFAULT_PR_TEMPLATE;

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
    decisionsDirOf(job.manifest.memory.dir),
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

export const stationRowsOf = (
  job: Pick<JobContext, 'assignment'>,
): StationRow[] =>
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

export const agentRunsOf = (
  job: Pick<JobContext, 'assignment'>,
): AgentRunRow[] =>
  job.assignment.jobs
    .filter(
      (entry) =>
        entry.stationId !== job.assignment.job.stationId &&
        entry.runner !== null,
    )
    .map(
      ({
        stationId,
        attempt,
        status,
        runner,
        model,
        durationMs,
        session,
        costUsd,
        usage,
      }) => ({
        stationId,
        attempt,
        status,
        runner,
        model,
        durationMs,
        session,
        costUsd,
        usage,
      }),
    );

// A station's checkpoint commit is the one its checkpoint file names; a station without one has no change.
const completedOf = async (
  job: JobContext,
  workspace: Workspace,
  stationIds: readonly string[],
  commits: readonly CommitRecord[],
): Promise<CompletedStation[]> =>
  Promise.all(
    stationIds.map(async (stationId): Promise<CompletedStation> => {
      const sha = (
        await readIfPresent(
          job.fs,
          join(stationDirOf(workspace, stationId), CHECKPOINT_FILE),
        )
      )?.trim();
      const commit = commits.find((entry) => entry.sha === sha);
      if (commit === undefined)
        return { stationId, subject: null, changes: '' };
      const [subject = '', ...rest] = commit.message.trim().split('\n');
      return {
        stationId,
        subject: subject.trim() || null,
        changes: rest.join('\n').trim(),
      };
    }),
  );

const pushBranch = async (
  job: JobContext,
  workspace: Workspace,
): Promise<void> => {
  await job.git.push(
    workspace.path,
    workspace.branch,
    (await replacedBy(job, workspace.path)) ?? job.replacesSha,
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
    const decisionsDir = decisionsDirOf(job.manifest.memory.dir);
    const added = await job.git.addedPaths(
      workspace.path,
      workspace.baseSha,
      decisionsDir,
    );
    if (added.length !== 1) {
      return {
        outcome: {
          kind: 'failed',
          feedback: `requireAdr needs exactly one new ${decisionsDir}/ entry, found ${added.length}`,
        },
      };
    }
  }
  const template = await templateOf(job);
  const problems = templateProblemsOf(template);
  if (problems.length > 0) {
    return {
      outcome: {
        kind: 'env_error',
        detail: `PR template ${PR_TEMPLATE_PATH} is invalid, nothing pushed: ${problems.join('; ')}`,
      },
    };
  }
  const commitText =
    job.line.deliver.commit === undefined
      ? ''
      : await sourceOf(job, workspace, job.line.deliver.commit);
  const title = prTitleOf(commitText, order.title);
  const evidence = steps.flatMap((step) => step.evidence ?? []);
  const report = await sourceOf(job, workspace, job.line.deliver.report);
  const body = deliverySections(
    {
      title: order.title,
      objective: order.body,
      changes: changesOf(commitText),
      decisions: await decisionsOf(job, workspace),
      report,
      checks: evidence
        .filter((entry) => entry.kind === 'check')
        .map(({ name, commit }) => ({ command: name, commit })),
      audit: await auditOf(job, workspace, evidence),
      stations: stationRowsOf(job),
      agentRuns: agentRunsOf(job),
    },
    template,
  );
  const texts: OutgoingText[] = [
    { location: 'PR title', text: title },
    { location: 'PR body', text: body.full },
    // The raw template and report are scanned too: a secret in text the template drops never reaches the body.
    { location: 'PR template', text: template },
    { location: 'Builder report', text: report },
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
  if (!job.skipOrderRemoval && job.line.deliver.to !== 'branch') {
    await job.git.removeTracked(
      workspace.path,
      join(ORDERS_DIR, `${order.slug}.md`),
      `chore(orders): remove delivered ${order.slug}\n\n- Delete the delivered order file`,
    );
  }
  let memoryWarning: string | undefined;
  let published: ForgeResult | undefined;
  if (deliversOf(job)) {
    const updatesMemory = job.line.deliver.to === 'new-pr';
    const beforeMemorySha = updatesMemory
      ? await job.git.headSha(workspace.path)
      : undefined;
    let hasMemoryCommit = false;
    const rollbackMemory = async (): Promise<void> => {
      if (beforeMemorySha === undefined || !hasMemoryCommit) return;
      await job.git.resetHard(workspace.path, beforeMemorySha);
      await job.git.discardChanges(workspace.path);
    };
    if (updatesMemory && beforeMemorySha !== undefined) {
      memoryWarning = await runMemoryAutoUpdate(job, workspace);
      const memoryCommits = await job.git.commitsSince(
        workspace.path,
        beforeMemorySha,
      );
      hasMemoryCommit = memoryCommits.length > 0;
      if (hasMemoryCommit) {
        const memoryFindings = outgoingFindings(memoryCommits, []);
        if (memoryFindings.length > 0) {
          await rollbackMemory();
          return {
            outcome: {
              kind: 'env_error',
              detail: `secret found, nothing pushed: ${describeFindings(memoryFindings)}`,
            },
          };
        }
      }
    }
    try {
      await job.note('push', workspace.branch);
      await pushBranch(job, workspace);
      if (updatesMemory) {
        published = await job.forgeOf(job.manifest).publishPr({
          cwd: workspace.path,
          branch: workspace.branch,
          baseBranch: workspace.baseBranch,
          title,
          body,
          draft: false,
        });
      }
    } catch (error) {
      await rollbackMemory();
      throw error;
    }
  }
  // The branch is pushed, so a leftover directory must not fail the delivery.
  await removeWorktree(job, workspace).catch(() => undefined);
  const warnings = [
    ...(memoryWarning ? [memoryWarning] : []),
    ...(published?.warnings ?? []),
  ];
  const warning = warnings.join('; ');
  return {
    outcome: {
      kind: 'passed',
      prUrl: published?.url,
      prNumber: published?.number,
      ...(warning ? { warning } : {}),
    },
    handoff: { report, commit: commitText },
  };
};

/** Forge failures never fail the escalation; a secret in anything outgoing stops the push, the PR and the issue. */
export const runEscalation = async (job: JobContext): Promise<StationRun> => {
  const { order, incident, steps } = job.assignment;
  const forge = job.forgeOf(job.manifest);
  const warnings: string[] = [];
  const scrub = (text: string): string => scrubLocalPaths(text, job.repoRoot);
  // Named from the assignment, so a broken worktree still lists the finished stations.
  const passed = steps
    .filter(
      (step) => step.status === 'passed' && !isSideStation(step.stationId),
    )
    .map((step) => step.stationId);
  const facts = {
    slug: order.slug,
    title: order.title,
    objective: scrub(order.body),
    reason: incident?.reason ?? null,
    stationId: incident?.stationId ?? null,
    summary: scrub(incident?.summary ?? ''),
    diagnosis: incident?.diagnosis ? scrub(incident.diagnosis) : null,
    incidentId: incident?.id ?? null,
    resumable: !isOnceCellId(job.cellId),
  };
  let completed: CompletedStation[] = passed.map((stationId) => ({
    stationId,
    subject: null,
    changes: '',
  }));
  const rebase = isRebaseOrder(job);
  const title = rebase ? order.title : `chore(genba): WIP ${order.title}`;
  const issueTitle = `${ANDON_TITLE_PREFIX} ${order.title}`;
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
    const message = `chore(genba): work in progress on ${order.slug}\n\n- Checkpoint of unfinished work`;
    if (!(await job.git.isClean(workspace.path))) {
      await job.git.commitAll(workspace.path, message);
    }
    // A pull request needs at least one commit.
    if (
      (await job.git.commitCountSince(workspace.path, workspace.baseSha)) === 0
    ) {
      await job.git.commitAll(workspace.path, message, { allowEmpty: true });
    }
    const commits = await job.git.commitsSince(
      workspace.path,
      workspace.baseSha,
    );
    completed = (await completedOf(job, workspace, passed, commits)).map(
      (station) => ({
        stationId: station.stationId,
        subject: station.subject === null ? null : scrub(station.subject),
        changes: scrub(station.changes),
      }),
    );
    const sections = escalationSections({ ...facts, completed, draftPrUrl });
    const findings = outgoingFindings(commits, [
      { location: 'PR title', text: title },
      { location: 'PR body', text: textsOf(sections) },
      { location: 'issue title', text: issueTitle },
      { location: 'issue body', text: textsOf(sections) },
      // Scrubbed text hides a token inside a replaced path, so the raw goal and incident text are read too.
      { location: 'order goal', text: order.body },
      { location: 'failure', text: incident?.summary ?? '' },
      { location: 'diagnosis', text: incident?.diagnosis ?? '' },
      // A secret in the report or the template stops the whole order from publishing, WIP included.
      {
        location: 'Builder report',
        text: await sourceOf(job, workspace, job.line.deliver.report),
      },
      { location: 'PR template', text: await templateOf(job) },
    ]);
    if (findings.length > 0) {
      return stop(
        `secret found, nothing pushed or published: ${describeFindings(findings)}`,
      );
    }
    if (deliversOf(job)) {
      await pushBranch(job, workspace);
      const draft = await forge.publishPr({
        cwd: workspace.path,
        branch: workspace.branch,
        baseBranch: workspace.baseBranch,
        title,
        body: blocksBody(sections),
        draft: true,
        ...(rebase ? { preserveTitle: true, labels: [REBASE_LABEL] } : {}),
      });
      draftPrUrl = draft.url;
      warnings.push(...draft.warnings);
    }
  } catch (error) {
    warnings.push(`draft PR failed: ${messageOf(error)}`);
  }
  let issueUrl: string | null = null;
  if (deliversOf(job)) {
    try {
      const issue = await forge.upsertAndonIssue({
        cwd: job.repoRoot,
        orderSlug: order.slug,
        title: issueTitle,
        body: escalationSections({ ...facts, completed, draftPrUrl }),
      });
      issueUrl = issue.url;
      warnings.push(...issue.warnings);
    } catch (error) {
      warnings.push(`andon issue failed: ${messageOf(error)}`);
    }
  }
  const outcome: JobOutcome = {
    kind: 'escalated',
    issueUrl,
    draftPrUrl,
    warning: warnings.length === 0 ? null : warnings.join('; '),
  };
  // The summary is extra: a role or file that cannot be read must not fail the handoff.
  const report = await ensureWorktree(job)
    .then((workspace) => sourceOf(job, workspace, job.line.deliver.report))
    .catch(() => '');
  return { outcome, handoff: { report, commit: '' } };
};
