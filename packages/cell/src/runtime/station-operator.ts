import { join, relative } from 'node:path';
import type { JobOutcome } from '@repo/contracts/jobs.contract';
import type { OperatorRequest } from '@repo/contracts/operator.contract';
import { checksOfLine, operatorOf } from '@repo/line/line';
import type { AgentDefinition, OperatorStation } from '@repo/line/line';
import {
  resolveGuidance,
  skillIndexOf,
  knowledgeIndexOf,
} from '../domain/guidance.ts';
import { guidanceOf, renderRole } from '../domain/role.ts';
import { logsCommandOf, workspaceLabelOf } from '@repo/line/cells';
import { decisionsDirOf, toPosixPath } from '@repo/line/runtime-paths';
import { rankMemoryPages } from '@repo/line/memory';
import { redactSecrets } from '@repo/line/secrets';
import type {
  OperatorHandler,
  OperatorResponse,
} from '../ports/operator.port.ts';
import type {
  AgentStatus,
  AgentStatusEvent,
  RunHandle,
  RunnerReport,
  RunSpec,
} from '@repo/runners/runner.port';
import type {
  JobContext,
  ProcessEnd,
  WarmSession,
  Workspace,
} from './context.ts';
import {
  CellStopped,
  MAX_WARM_RETRIES,
  raceEnd,
  readIfPresent,
  roleOf,
  runTracked,
  stationDirOf,
  tailOf,
} from './context.ts';
import {
  guardCheckViolations,
  guardViolations,
  readOutputs,
  restoreWorktree,
} from './guard-validator.ts';
import type { GuardTarget } from './guard-validator.ts';
import { operatorCommandOf, orNone, promptFooter } from './prompt.ts';
import type { StationInput } from './prompt.ts';

const RULE_FILES: readonly string[] = [
  'AGENTS.md',
  'CLAUDE.md',
  'CONTRIBUTING.md',
  '.cursorrules',
  '.github/copilot-instructions.md',
];
const PROMPT_FILE = 'prompt.md';
const LOG_FILE = 'step.log';
export const CHECKPOINT_FILE = 'checkpoint';

// After an accepted report the agent gets this long to exit before it is stopped.
const EXIT_GRACE_MS = 10_000;
export const BLOCKED_DEBOUNCE_MS = 3_000;
export const IDLE_NUDGE_SETTLE_MS = 5_000;
const MAX_IDLE_NUDGES = 1;
const SPAWN_FAILED_EXIT = 127;
const GATE_OUTPUT = 'gate';
const GATE_FILE = 'gate.log';
const CHECKPOINT_PREFIX = 'chore(genba):';
export const JUDGE_PROFILE = 'doctor';

export type StationRun = {
  outcome: JobOutcome;
  /** what the order produced, for the run summary; never sent to the Factory */
  handoff?: { report: string; commit: string };
  agent?: AgentDefinition;
  report?: RunnerReport;
};

export type AgentRun = {
  outcome: JobOutcome;
  report?: RunnerReport;
};

export type AgentTask = {
  workspace: Workspace;
  stationId: string;
  agent: AgentDefinition;
  /** values for the ROLE.md inputs, without `operatorCommand` */
  inputs: Record<string, string>;
  stationInputs: readonly StationInput[];
  verbs: readonly string[];
  accept: (
    request: OperatorRequest,
    outputs: Readonly<Record<string, string | undefined>>,
  ) => JobOutcome | { refusal: string } | null;
};

const adrNoteOf = (job: JobContext, permission: 'read' | 'write'): string =>
  job.line.deliver.requireAdr && permission === 'write'
    ? `\n\n## Decision Record\n\nDelivery needs exactly one new file in \`${decisionsDirOf(job.manifest.memory.dir)}/\` for the whole order, with \`summary\` and \`why\` frontmatter. Add it, or update the one an earlier attempt added.`
    : '';

const refused = (message: string): OperatorResponse => ({
  code: 409,
  type: 'invalid_state',
  message,
});

const guardFailed = (violations: string[]): OperatorResponse => ({
  code: 422,
  type: 'guard_failed',
  message: 'fix these and report again',
  violations,
});

const statusDetailOf = (event: AgentStatusEvent): string => {
  const base = `${event.status} turn=${event.turn}`;
  const raw = event.msg === undefined ? base : `${base} ${event.msg}`;
  return redactSecrets(raw.replaceAll(/\s+/g, ' ').trim());
};

const idleNudgeMessage = (
  operatorCommand: string,
  verbs: readonly string[],
): string => {
  const options = verbs.map((verb) => `${operatorCommand} ${verb}`).join(' | ');
  return `You finished your turn without reporting. Report your result now using one of: ${options}`;
};

const createStatusObserver = (
  job: JobContext,
  isAccepted: () => boolean,
  sendNudge: (event: AgentStatusEvent) => Promise<boolean>,
): {
  onStatus: NonNullable<RunSpec['onStatus']>;
  blocked: Promise<{ turn: number; msg?: string }>;
  silentIdle: Promise<{ turn: number }>;
  lastStatus: () => AgentStatus | undefined;
  cancel: () => void;
} => {
  const blocked = Promise.withResolvers<{ turn: number; msg?: string }>();
  const silentIdle = Promise.withResolvers<{ turn: number }>();
  let blockedTimer: ReturnType<typeof setTimeout> | undefined;
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  let blockedResolved = false;
  let idleFailed = false;
  let nudgesSent = 0;
  let latestStatus: AgentStatus | undefined;

  const clearBlocked = (): void => {
    if (blockedTimer !== undefined) {
      clearTimeout(blockedTimer);
      blockedTimer = undefined;
    }
  };

  const clearIdle = (): void => {
    if (idleTimer !== undefined) {
      clearTimeout(idleTimer);
      idleTimer = undefined;
    }
  };

  const cancel = (): void => {
    clearBlocked();
    clearIdle();
  };

  const onStatus = (event: AgentStatusEvent): void => {
    latestStatus = event.status;
    void job.note('agent status', statusDetailOf(event));
    if (event.status !== 'blocked') {
      clearBlocked();
    } else if (!blockedResolved && !isAccepted()) {
      clearBlocked();
      blockedTimer = setTimeout(() => {
        blockedTimer = undefined;
        if (blockedResolved || isAccepted()) return;
        blockedResolved = true;
        blocked.resolve({
          turn: event.turn,
          ...(event.msg !== undefined ? { msg: event.msg } : {}),
        });
      }, BLOCKED_DEBOUNCE_MS);
    }

    clearIdle();
    if (
      (event.status !== 'idle' && event.status !== 'done') ||
      event.turn <= 0 ||
      idleFailed ||
      isAccepted()
    ) {
      return;
    }
    idleTimer = setTimeout(() => {
      idleTimer = undefined;
      if (idleFailed || isAccepted()) return;
      if (nudgesSent < MAX_IDLE_NUDGES) {
        nudgesSent += 1;
        void sendNudge(event)
          .then((sent) => {
            if (sent) {
              void job.note(
                'agent idle nudge',
                `${event.status} turn=${event.turn}`,
              );
            }
          })
          .catch(() => undefined);
        return;
      }
      idleFailed = true;
      silentIdle.resolve({ turn: event.turn });
    }, IDLE_NUDGE_SETTLE_MS);
  };

  return {
    onStatus,
    blocked: blocked.promise,
    silentIdle: silentIdle.promise,
    lastStatus: () => latestStatus,
    cancel,
  };
};

const endDetailOf = (end: ProcessEnd, log: string): JobOutcome => {
  if (end.kind === 'exited' && end.exitCode === SPAWN_FAILED_EXIT) {
    return { kind: 'env_error', detail: `the runner did not start\n${log}` };
  }
  if (end.kind === 'blocked') {
    const suffix = end.msg ? `: ${redactSecrets(end.msg)}` : '';
    const tail = tailOf(log);
    const body = tail.length > 0 ? `\n${tail}` : '';
    if (end.turn === 0) {
      return {
        kind: 'env_error',
        detail: `agent blocked at startup${suffix}${body}`,
      };
    }
    return {
      kind: 'blocked',
      reason: `agent blocked on turn ${end.turn}${suffix}${body}`,
    };
  }
  if (end.kind === 'silent_idle') {
    const tail = tailOf(log);
    const body = tail.length > 0 ? `\n${tail}` : '';
    return {
      kind: 'failed',
      feedback: `the agent became idle on turn ${end.turn} again after a nudge without calling \`genba operator\`${body}`,
    };
  }
  const cause =
    end.kind === 'timeout'
      ? 'the station timed out'
      : `the runner exited with code ${end.kind === 'exited' ? end.exitCode : 0}`;
  return {
    kind: 'failed',
    feedback: `${cause} before an accepted \`genba operator\` report\n${tailOf(log)}`,
  };
};

const stationInputsOf = async (
  job: JobContext,
  workspace: Workspace,
  station: OperatorStation,
): Promise<StationInput[]> =>
  Promise.all(
    station.inputs.map(async (name) => {
      const [stationId = '', output = ''] = name.split('.');
      const source = job.line.stations.find((entry) => entry.id === stationId);
      const file =
        source?.kind === 'operator'
          ? (await roleOf(job, operatorOf(job.line, source).profile)).config
              .outputs[output]?.file
          : output === GATE_OUTPUT
            ? GATE_FILE
            : undefined;
      const content =
        file === undefined
          ? undefined
          : await readIfPresent(
              job.fs,
              join(stationDirOf(workspace, stationId), file),
            );
      return { name, content: tailOf(content ?? '') };
    }),
  );

const presentIn = async (
  job: JobContext,
  workspace: Workspace,
  paths: readonly string[],
): Promise<string[]> => {
  const found = await Promise.all(
    paths.map(async (path) =>
      (await job.fs.exists(join(workspace.path, path))) ? path : null,
    ),
  );
  return found.filter((path) => path !== null);
};

const roleInputsOf = async (
  job: JobContext,
  workspace: Workspace,
  roleName: string,
): Promise<Record<string, string>> => {
  const { order, feedback } = job.assignment;
  const role = await roleOf(job, roleName);
  const gate = job.line.stations.find((entry) => entry.kind === 'inspection');
  const values: Record<string, () => Promise<string>> = {
    order: async () => `# ${order.title}\n\n${order.body}`,
    checks: async () =>
      checksOfLine(job.line)
        .map((check) => `- \`${check}\``)
        .join('\n'),
    feedback: async () => feedback ?? '',
    diff: () => job.git.diffSince(workspace.path, workspace.baseSha),
    gateOutput: async () =>
      gate === undefined
        ? ''
        : tailOf(
            (await readIfPresent(
              job.fs,
              join(stationDirOf(workspace, gate.id), GATE_FILE),
            )) ?? '',
          ),
  };
  return Object.fromEntries(
    await Promise.all(
      Object.keys(role.prompt.input)
        .filter((name) => name !== 'operatorCommand')
        .map(async (name) => [name, orNone(await values[name]?.())]),
    ),
  );
};

const warmFeedbackMessage = (
  feedback: string,
  operatorCommand: string,
  promptPath: string,
): string =>
  `Retry feedback from the previous check:\n\n${feedback.trim()}\n\nUpdated instructions are in ${promptPath}. Fix the issues above and report again with ${operatorCommand}.`;

const isWarmEligible = (
  session: WarmSession | undefined,
  orderId: string,
  stationId: string,
  agent: AgentDefinition,
  feedback: string | null,
): session is WarmSession =>
  session !== undefined &&
  feedback !== null &&
  feedback.trim().length > 0 &&
  session.orderId === orderId &&
  session.stationId === stationId &&
  session.runner === agent.runner &&
  session.model === agent.model &&
  session.profile === agent.profile &&
  session.permission === agent.permission &&
  session.warmRetriesUsed < MAX_WARM_RETRIES;

const buildAccept =
  (isJudge: boolean): AgentTask['accept'] =>
  (request, outputs) => {
    if (request.verb === 'block') {
      return { kind: 'blocked', reason: request.reason };
    }
    if (!isJudge) {
      return request.verb === 'done'
        ? { kind: 'passed', summary: request.summary }
        : null;
    }
    if (request.verb !== 'verdict') return null;
    if (request.verdict === 'pass') return { kind: 'passed' };
    const feedback = request.feedback ?? Object.values(outputs)[0]?.trim();
    return feedback
      ? { kind: 'failed', feedback }
      : { refusal: 'write the audit output or pass --feedback' };
  };

// The Line's checkpoint: each passed write station owns one commit. A retry amends
// it, so a rejected message or file can be fixed without the agent rewriting history.
const checkpoint = async (
  job: JobContext,
  workspace: Workspace,
  roleName: string,
  stationDir: string,
): Promise<void> => {
  const marker = join(stationDir, CHECKPOINT_FILE);
  // Only the commit genba made last is amended: anyone else's commit stays as it is.
  const amend =
    (await readIfPresent(job.fs, marker))?.trim() ===
    (await job.git.headSha(workspace.path));
  if (!amend && (await job.git.isClean(workspace.path))) return;
  const commit = (await roleOf(job, roleName)).config.outputs['commit'];
  const message =
    commit === undefined
      ? undefined
      : await readIfPresent(job.fs, join(stationDir, commit.file));
  await job.git.commitAll(
    workspace.path,
    message?.trim() || `${CHECKPOINT_PREFIX} ${job.assignment.order.slug}`,
    { amend },
  );
  await job.fs.writeText(marker, `${await job.git.headSha(workspace.path)}\n`);
};

export const runAgent = async (
  job: JobContext,
  task: AgentTask,
): Promise<AgentRun> => {
  const { workspace, stationId, agent } = task;
  const { profile, permission } = agent;
  const role = await roleOf(job, profile);
  if (!(await job.catalog.isInstalled(agent.runner))) {
    return {
      outcome: {
        kind: 'env_error',
        detail: `runner "${agent.runner}" is not installed`,
      },
    };
  }
  if (permission === 'read' && !job.catalog.restrictsReadMode(agent.runner)) {
    return {
      outcome: {
        kind: 'env_error',
        detail: `runner "${agent.runner}" cannot be restricted to read mode, so it cannot run role "${profile}"`,
      },
    };
  }
  if (
    permission === 'write' &&
    !(await job.git.hasAuthorIdentity(workspace.path))
  ) {
    return {
      outcome: {
        kind: 'env_error',
        detail:
          'git author identity is not configured (run git config --global user.name and user.email)',
      },
    };
  }
  // Checked in the worktree, after `changeover.worktree` had its chance to generate them.
  const listed = guidanceOf(role, job.manifest);
  const rules = await resolveGuidance(job.fs, workspace.path, listed.rules);
  const skills = await resolveGuidance(job.fs, workspace.path, listed.skills);
  const missing = [...rules.missing, ...skills.missing];
  if (missing.length > 0) {
    return {
      outcome: {
        kind: 'env_error',
        detail: `role "${profile}" requires missing files: ${missing.join(', ')}`,
      },
    };
  }
  const { order } = job.assignment;
  const memory = job.manifest.memory.enabled
    ? {
        dir: job.manifest.memory.dir,
        pages: rankMemoryPages(
          await knowledgeIndexOf(
            job.fs,
            workspace.path,
            job.manifest.memory.dir,
          ),
          `${order.title}\n${order.body}`,
        ),
      }
    : undefined;
  const guidance = {
    rules: rules.files,
    skills: await skillIndexOf(job.fs, workspace.path, skills.files),
    ...(memory !== undefined ? { memory } : {}),
    fallback: await presentIn(job, workspace, RULE_FILES),
  };
  const stationDir = stationDirOf(workspace, stationId);
  // An output left by an earlier attempt must not satisfy this one.
  for (const { file } of Object.values(role.config.outputs)) {
    await job.fs.remove(join(stationDir, file));
  }
  const operatorCommand = operatorCommandOf(job.selfCommand);
  const prompt = `${renderRole(role, {
    ...task.inputs,
    operatorCommand,
  })}\n\n${promptFooter(
    {
      guidance,
      role,
      workspace,
      stationDir,
      operatorCommand,
      inputs: task.stationInputs,
    },
    task.verbs,
  )}${adrNoteOf(job, permission)}\n`;
  const promptPath = join(stationDir, PROMPT_FILE);
  await job.fs.writeText(promptPath, prompt);
  const target: GuardTarget = {
    role,
    workspace,
    stationDir,
    permission,
    startSha: await job.git.headSha(workspace.path),
  };
  const reported = Promise.withResolvers<JobOutcome>();
  let accepted: JobOutcome | undefined;

  const handle = async (
    request: OperatorRequest,
  ): Promise<OperatorResponse> => {
    if (request.verb === 'context') return { code: 200, prompt };
    if (request.verb === 'read') {
      return { code: 200, outputs: await readOutputs(job, target) };
    }
    if (accepted !== undefined) return refused('a report was already accepted');
    const outcome = task.accept(request, await readOutputs(job, target));
    if (outcome === null) {
      return refused(`role "${profile}" cannot use "${request.verb}"`);
    }
    if ('refusal' in outcome) return guardFailed([outcome.refusal]);
    // A blocked agent may be unable to satisfy any guard.
    if (outcome.kind !== 'blocked') {
      const violations = await guardViolations(job, target);
      if (violations.length > 0) return guardFailed(violations);
      const checkViolations = await guardCheckViolations(job, target);
      if (checkViolations.length > 0) return guardFailed(checkViolations);
    }
    accepted = outcome;
    setTimeout(() => reported.resolve(outcome), EXIT_GRACE_MS).unref();
    return { code: 200, accepted: true };
  };

  const logPath = join(stationDir, LOG_FILE);
  // Each attempt is archived on its own, so its log starts empty.
  await job.fs.remove(logPath);
  const canWarm =
    job.runner.send !== undefined && job.warmSession !== undefined;
  let end: ProcessEnd | undefined;
  let activeHandle: RunHandle | undefined;
  const nudgeText = idleNudgeMessage(operatorCommand, task.verbs);
  const statusObserver = createStatusObserver(
    job,
    () => accepted !== undefined,
    async (event) => {
      if (activeHandle === undefined || job.runner.send === undefined) {
        return false;
      }
      // herdr-core rejects --if idle with exit 10 when status is done.
      const options =
        event.status === 'idle' ? { ifStatus: 'idle' as const } : undefined;
      return job.runner.send(activeHandle, nudgeText, options);
    },
  );
  let activeWarm:
    | {
        handle: RunHandle;
        command: string;
        warmRetriesUsed: number;
        setHandler: (next: OperatorHandler) => void;
        setStatusHandler: (next: RunSpec['onStatus']) => void;
        closeEndpoint: () => Promise<void>;
      }
    | undefined;

  if (canWarm) {
    const existing = job.warmSession!.get();
    if (
      isWarmEligible(
        existing,
        order.id,
        stationId,
        agent,
        job.assignment.feedback,
      )
    ) {
      if (job.signal.aborted) throw new CellStopped();
      existing.setHandler(handle);
      existing.setStatusHandler(statusObserver.onStatus);
      existing.warmRetriesUsed += 1;
      await job.note(
        'agent warm retry',
        `${agent.runner} ${agent.model ?? 'default'} ${existing.warmRetriesUsed}/${MAX_WARM_RETRIES}`,
      );
      const message = warmFeedbackMessage(
        job.assignment.feedback!,
        operatorCommand,
        promptPath,
      );
      let sent = false;
      if (existing.lastStatus === 'idle') {
        sent = await job.runner.send!(existing.handle, message, {
          ifStatus: 'idle',
        }).catch(() => false);
      }
      if (!sent) {
        await job.runner.interrupt?.(existing.handle).catch(() => false);
        sent = await job.runner.send!(existing.handle, message).catch(
          () => false,
        );
      }
      if (sent) {
        activeHandle = existing.handle;
        activeWarm = {
          handle: existing.handle,
          command: existing.command,
          warmRetriesUsed: existing.warmRetriesUsed,
          setHandler: existing.setHandler,
          setStatusHandler: existing.setStatusHandler,
          closeEndpoint: existing.closeEndpoint,
        };
        try {
          end = await raceEnd(
            job,
            existing.handle,
            existing.command,
            agent.timeoutMs,
            reported.promise,
            statusObserver.blocked,
            statusObserver.silentIdle,
          );
        } catch (error) {
          statusObserver.cancel();
          job.warmSession!.set(undefined);
          await job.runner.abort(existing.handle).catch(() => false);
          await existing.closeEndpoint().catch(() => undefined);
          await job.trackRunner(null).catch(() => undefined);
          throw error;
        }
      } else {
        await job.warmSession!.teardown();
      }
    } else if (existing !== undefined) {
      await job.warmSession!.teardown();
    }
  }

  if (end === undefined) {
    await job.note(
      'agent start',
      `${agent.runner} ${agent.model ?? 'default'} ${permission}`,
    );
    const line = job.catalog.commandLine(
      agent.runner,
      toPosixPath(relative(workspace.path, promptPath)),
      { model: agent.model, permission, headless: false },
    );
    if (line === undefined) {
      throw new Error(
        `Runner "${agent.runner}" does not support interactive mode`,
      );
    }
    if (canWarm) {
      let currentHandler: OperatorHandler = handle;
      let currentStatusHandler: RunSpec['onStatus'] = statusObserver.onStatus;
      const setHandler = (next: OperatorHandler): void => {
        currentHandler = next;
      };
      const setStatusHandler = (next: RunSpec['onStatus']): void => {
        currentStatusHandler = next;
      };
      const session = await job.operator.open((request) =>
        currentHandler(request),
      );
      const closeEndpoint = (): Promise<void> => job.operator.close();
      let startedHandle: RunHandle;
      try {
        if (job.signal.aborted) throw new CellStopped();
        startedHandle = await job.runner.start({
          ...line,
          cwd: workspace.path,
          env: session.env,
          inherit: [
            ...job.catalog.authEnv(agent.runner),
            ...job.manifest.envAllowlist,
          ],
          logPath,
          onStatus: (event) => currentStatusHandler?.(event),
          pane: {
            workspace: workspaceLabelOf(
              job.manifest.project,
              job.repoRoot,
              job.cellId,
            ),
            tab: `${stationId}:${job.assignment.order.slug}`,
            logsCommand: logsCommandOf(job.selfCommand, job.cellId),
          },
        });
      } catch (error) {
        await closeEndpoint().catch(() => undefined);
        throw error;
      }
      activeHandle = startedHandle;
      activeWarm = {
        handle: startedHandle,
        command: line.command,
        warmRetriesUsed: 0,
        setHandler,
        setStatusHandler,
        closeEndpoint,
      };
      try {
        end = await raceEnd(
          job,
          startedHandle,
          line.command,
          agent.timeoutMs,
          reported.promise,
          statusObserver.blocked,
          statusObserver.silentIdle,
        );
      } catch (error) {
        statusObserver.cancel();
        await job.runner.abort(startedHandle).catch(() => false);
        await closeEndpoint().catch(() => undefined);
        await job.trackRunner(null).catch(() => undefined);
        throw error;
      }
    } else {
      const session = await job.operator.open(handle);
      try {
        end = await runTracked(
          job,
          {
            ...line,
            cwd: workspace.path,
            env: session.env,
            inherit: [
              ...job.catalog.authEnv(agent.runner),
              ...job.manifest.envAllowlist,
            ],
            logPath,
            onStatus: statusObserver.onStatus,
            pane: {
              workspace: workspaceLabelOf(
                job.manifest.project,
                job.repoRoot,
                job.cellId,
              ),
              tab: `${stationId}:${job.assignment.order.slug}`,
              logsCommand: logsCommandOf(job.selfCommand, job.cellId),
            },
          },
          agent.timeoutMs,
          reported.promise,
          statusObserver.blocked,
          statusObserver.silentIdle,
        );
      } finally {
        statusObserver.cancel();
        await job.operator.close();
      }
    }
  }
  statusObserver.cancel();
  await job.note(
    'agent end',
    end.kind === 'exited' ? `exit ${end.exitCode}` : end.kind,
  );
  if (
    activeWarm !== undefined &&
    job.warmSession !== undefined &&
    (end.kind === 'blocked' || end.kind === 'silent_idle')
  ) {
    // Abort before reading step.log so herdr-core captures the screen tail first.
    job.warmSession.set(undefined);
    await job.runner.abort(activeWarm.handle).catch(() => false);
    await activeWarm.closeEndpoint().catch(() => undefined);
    await job.trackRunner(null).catch(() => undefined);
    activeWarm = undefined;
  }
  const log = (await readIfPresent(job.fs, logPath)) ?? '';
  let outcome = accepted ?? endDetailOf(end, log);
  // The agent kept running after its report, so check again now that it is gone.
  if (accepted !== undefined && accepted.kind !== 'blocked') {
    const violations = await guardViolations(job, target);
    if (violations.length > 0) {
      outcome = {
        kind: 'failed',
        feedback: `the worktree broke the role guards after the report\n${violations.join('\n')}`,
      };
    }
  }
  if (activeWarm !== undefined && job.warmSession !== undefined) {
    const canPark =
      end.kind === 'signalled' &&
      (outcome.kind === 'passed' || outcome.kind === 'failed');
    if (canPark) {
      job.warmSession.set({
        handle: activeWarm.handle,
        orderId: order.id,
        stationId,
        runner: agent.runner,
        model: agent.model,
        profile: agent.profile,
        permission: agent.permission,
        command: activeWarm.command,
        warmRetriesUsed: activeWarm.warmRetriesUsed,
        lastStatus: statusObserver.lastStatus(),
        setHandler: activeWarm.setHandler,
        setStatusHandler: activeWarm.setStatusHandler,
        closeEndpoint: activeWarm.closeEndpoint,
      });
    } else {
      job.warmSession.set(undefined);
      await job.runner.abort(activeWarm.handle).catch(() => false);
      await activeWarm.closeEndpoint().catch(() => undefined);
      await job.trackRunner(null).catch(() => undefined);
    }
  }
  if (permission === 'read') await restoreWorktree(job, target);
  return { outcome, report: job.catalog.parseOutput(agent.runner, log) };
};

export const runOperatorStation = async (
  job: JobContext,
  workspace: Workspace,
  station: OperatorStation,
): Promise<StationRun> => {
  const agent = operatorOf(job.line, station);
  const isJudge = agent.profile === JUDGE_PROFILE;
  const { outcome: judged, report } = await runAgent(job, {
    workspace,
    stationId: station.id,
    agent,
    inputs: await roleInputsOf(job, workspace, agent.profile),
    stationInputs: await stationInputsOf(job, workspace, station),
    verbs: isJudge
      ? ['verdict pass', 'verdict fail', 'block "<reason>"']
      : ['done', 'block "<reason>"'],
    accept: buildAccept(isJudge),
  });
  const outcome: JobOutcome =
    judged.kind === 'passed' && isJudge
      ? {
          ...judged,
          evidence: [
            {
              kind: 'audit',
              name: 'audit',
              commit: await job.git.headSha(workspace.path),
            },
          ],
        }
      : judged;
  const role = await roleOf(job, agent.profile);
  if (
    outcome.kind === 'passed' &&
    agent.permission === 'write' &&
    !role.config.guards.preserveCommits
  ) {
    await checkpoint(
      job,
      workspace,
      agent.profile,
      stationDirOf(workspace, station.id),
    );
  }
  return { outcome, agent, report };
};
