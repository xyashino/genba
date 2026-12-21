import { claimJobContract } from '@repo/contracts/jobs.contract';
import type { JobAssignment } from '@repo/contracts/jobs.contract';
import {
  DELIVER_STATION,
  ESCALATE_STATION,
  MECHANIC_STATION,
  isSideStation,
} from '@repo/line/stations';
import { basename, join } from 'node:path';
import {
  runDirOf,
  runFailuresPathOf,
  runSummaryPathOf,
  timelinePathOf,
} from '@repo/line/cells';
import { CELL_DIR } from '@repo/line/runtime-paths';
import { timelineLineOf } from '@repo/line/timeline';
import { redactSecrets, redactStrings } from '@repo/line/secrets';
import { formatRunSummary } from '@repo/line/memory';
import type { RunSummary } from '@repo/line/memory';
import type { ClockPort } from '@repo/host/ports/clock.port';
import { ApiError, ApiUnreachableError } from '../ports/loopback-api.port.ts';
import type { LoopbackApiPort } from '../ports/loopback-api.port.ts';
import type {
  CellDeps,
  JobContext,
  WarmSession,
  WarmSessionHolder,
} from './context.ts';
import type { LineDefinition } from '@repo/line/line';
import { CellStopped, deliversOf, loadLine, loadManifest } from './context.ts';
import { writeLocalRun } from './local-run.ts';
import { runDeliverStation, runEscalation } from './station-deliver.ts';
import { runInspectionStation } from './station-inspection.ts';
import { runMechanicStation } from './station-mechanic.ts';
import { runOperatorStation } from './station-operator.ts';
import type { StationRun } from './station-operator.ts';
import {
  WORKTREE_LOG,
  ensureWorktree,
  runWorktreeHook,
  worktreePathOf,
} from './worktree.ts';

const IDLE_MS = 500;
const MAX_UNREACHABLE = 10;
const REPORT_TRIES = 5;
const MAX_FAILURE_CHARS = 500;
const MAX_CONTEXT_CHARS = 2000;
const ARCHIVE_ERROR_FILE = 'error.txt';
const OPTIONAL_LOG_FILES: ReadonlySet<string> = new Set([
  'step.log',
  'gate.log',
]);
const FAILURE_KINDS: ReadonlySet<string> = new Set([
  'failed',
  'blocked',
  'env_error',
  'resolved',
]);

export type LoopDeps = Omit<CellDeps, 'note'> & {
  cellId: string;
  api: LoopbackApiPort;
  clock: ClockPort;
  log: (line: string) => void;
};

// A Cell that cannot report would leave its job running forever; exiting makes the daemon requeue it.
class ReportLost extends Error {}

const withWarning = (
  result: string,
  warning: string | null | undefined,
): string => {
  if (!warning) return result;
  return result === ''
    ? `warning: ${warning}`
    : `${result}; warning: ${warning}`;
};

// The warning goes into the timeline with the result, so `genba run` shows it.
const reasonOf = (outcome: StationRun['outcome']): string => {
  switch (outcome.kind) {
    case 'failed':
      return outcome.feedback;
    case 'blocked':
      return outcome.reason;
    case 'env_error':
      return outcome.detail;
    case 'resolved':
      return outcome.resolution;
    case 'passed':
      return withWarning(
        outcome.prUrl ?? outcome.summary ?? '',
        outcome.warning,
      );
    case 'escalated':
      return withWarning(outcome.issueUrl ?? '', outcome.warning);
  }
};

// A timeline that cannot be written must not stop the job.
const noteFor =
  (deps: LoopDeps, { job, order }: JobAssignment): CellDeps['note'] =>
  async (action, detail) => {
    try {
      await deps.fs.appendText(
        join(deps.repoRoot, timelinePathOf(deps.cellId)),
        timelineLineOf({
          at: new Date(deps.clock.now()).toISOString(),
          cell: deps.cellId,
          order: order.slug,
          station: job.stationId,
          job: job.id,
          action,
          detail: detail === undefined ? undefined : redactSecrets(detail),
        }),
      );
    } catch (error) {
      deps.log(`timeline not written: ${String(error)}`);
    }
  };

const listOrNote = async (
  deps: LoopDeps,
  dir: string,
  note: CellDeps['note'],
): Promise<string[]> => {
  try {
    return await deps.fs.filesAt(dir);
  } catch (error) {
    await note('archive failed', `${basename(dir)}: ${String(error)}`);
    return [];
  }
};

// Copies what the station wrote out of the worktree, which delivery removes.
const archive = async (
  deps: LoopDeps,
  { job, order }: JobAssignment,
  note: CellDeps['note'],
): Promise<void> => {
  const cellDir = join(worktreePathOf(deps.repoRoot, order.slug), CELL_DIR);
  const target = join(deps.repoRoot, runDirOf(order.id, job.stationId, job.id));
  const stationDir = join(cellDir, job.stationId);
  const files = [
    ...(await listOrNote(deps, stationDir, note)),
    ...(await listOrNote(deps, join(cellDir, WORKTREE_LOG), note)),
  ];
  for (const file of files) {
    // Pane launchers hold the operator token.
    if (/\.sh(\.|$)/.test(file)) continue;
    const name = basename(file);
    try {
      await deps.fs.writeText(
        join(target, name),
        redactSecrets(await deps.fs.readText(file)),
        0o600,
      );
    } catch (error) {
      if (
        OPTIONAL_LOG_FILES.has(name) &&
        !(await deps.fs.exists(file).catch(() => false))
      ) {
        continue;
      }
      await note('archive failed', `${name}: ${String(error)}`);
    }
  }
};

const archiveOrNote = (
  deps: LoopDeps,
  assignment: JobAssignment,
  note: CellDeps['note'],
): Promise<void> =>
  archive(deps, assignment, note).catch((error: unknown) =>
    note('archive failed', String(error)),
  );

const archiveError = async (
  deps: LoopDeps,
  { job, order }: JobAssignment,
  error: unknown,
  note: CellDeps['note'],
): Promise<void> => {
  const message =
    error instanceof Error ? error.message.trim() : String(error).trim();
  if (message === '') return;
  const target = join(deps.repoRoot, runDirOf(order.id, job.stationId, job.id));
  await deps.fs
    .writeText(
      join(target, ARCHIVE_ERROR_FILE),
      `${redactSecrets(message)}\n`,
      0o600,
    )
    .catch((writeError: unknown) =>
      note('archive failed', `${ARCHIVE_ERROR_FILE}: ${String(writeError)}`),
    );
};

// Retries leave no trace in the final summary, so each failure is kept as it happens.
const recordFailure = async (
  deps: LoopDeps,
  { job, order }: JobAssignment,
  outcome: StationRun['outcome'],
): Promise<void> => {
  if (!FAILURE_KINDS.has(outcome.kind)) return;
  const reason = redactSecrets(reasonOf(outcome))
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_FAILURE_CHARS);
  await deps.fs.appendText(
    join(deps.repoRoot, runFailuresPathOf(order.id)),
    `${job.stationId} attempt ${job.attempt} ${outcome.kind}: ${reason}\n`,
  );
};

const failuresOf = async (
  deps: LoopDeps,
  orderId: string,
): Promise<string[]> => {
  const path = join(deps.repoRoot, runFailuresPathOf(orderId));
  return (await deps.fs.exists(path))
    ? (await deps.fs.readText(path)).split('\n').filter(Boolean)
    : [];
};

const writeRunSummary = async (
  deps: LoopDeps,
  assignment: JobAssignment,
  { outcome, handoff }: StationRun,
): Promise<void> => {
  const { job, order, steps, incident } = assignment;
  const isDelivered =
    job.stationId === DELIVER_STATION && outcome.kind === 'passed';
  const isEscalated =
    job.stationId === ESCALATE_STATION && outcome.kind === 'escalated';
  if (!isDelivered && !isEscalated) return;
  const stations = steps
    .filter(
      (step) =>
        step.attemptsUsed > 0 &&
        !isSideStation(step.stationId) &&
        step.stationId !== job.stationId,
    )
    .map(({ stationId, status, attemptsUsed }) => ({
      stationId,
      status,
      attemptsUsed,
    }));
  const notes = [
    ...(isDelivered && outcome.prUrl ? [`pr ${outcome.prUrl}`] : []),
    ...(isEscalated && incident?.summary ? [incident.summary] : []),
    ...(isEscalated && incident?.diagnosis ? [incident.diagnosis] : []),
    ...(await failuresOf(deps, order.id)),
  ];
  // Redacted before the cut, which could otherwise leave half a token unmatched.
  const context = [
    { heading: 'Order', text: order.body },
    { heading: 'Report', text: handoff?.report ?? '' },
    { heading: 'Commit', text: handoff?.commit ?? '' },
  ].map(({ heading, text }) => ({
    heading,
    text: redactSecrets(text).trim().slice(0, MAX_CONTEXT_CHARS),
  }));
  const record: RunSummary = {
    orderId: order.id,
    slug: order.slug,
    title: order.title,
    line: order.line,
    outcome: isDelivered ? 'delivered' : 'escalated',
    ...(isDelivered && outcome.prNumber !== undefined
      ? { prNumber: outcome.prNumber }
      : {}),
    ...(isDelivered && outcome.prUrl ? { prUrl: outcome.prUrl } : {}),
    recordedAt: new Date(deps.clock.now()).toISOString(),
    stations,
    notes,
  };
  const markdown = formatRunSummary(record, context);
  await deps.fs.writeText(
    join(deps.repoRoot, runSummaryPathOf(order.id)),
    redactSecrets(markdown),
    0o600,
  );
};

const runStation = async (job: JobContext): Promise<StationRun> => {
  const { stationId } = job.assignment.job;
  if (stationId === ESCALATE_STATION) return runEscalation(job);
  if (stationId === MECHANIC_STATION) {
    return runMechanicStation(job, await ensureWorktree(job));
  }
  const workspace = await ensureWorktree(job, { changeover: true });
  const failure = await runWorktreeHook(job, workspace);
  if (failure !== null) {
    return { outcome: { kind: 'env_error', detail: failure } };
  }
  if (stationId === DELIVER_STATION) return runDeliverStation(job, workspace);
  const station = job.line.stations.find((entry) => entry.id === stationId);
  if (station === undefined) {
    throw new Error(`line ${job.line.name} has no station ${stationId}`);
  }
  return station.kind === 'operator'
    ? runOperatorStation(job, workspace, station)
    : runInspectionStation(job, workspace, station);
};

const report = async (
  deps: LoopDeps,
  jobId: string,
  body: object,
): Promise<void> => {
  for (let attempt = 1; ; attempt += 1) {
    try {
      await deps.api.request('POST', `/jobs/${jobId}/complete`, body);
      return;
    } catch (error) {
      // 409: the daemon already took the job back.
      if (error instanceof ApiError && error.status === 409) return;
      const reason = error instanceof Error ? error.message : String(error);
      deps.log(`report failed: ${reason}`);
      if (attempt >= REPORT_TRIES) throw new ReportLost(reason);
      await deps.clock.sleep(IDLE_MS * attempt);
    }
  }
};

const createWarmSessionHolder = (deps: LoopDeps): WarmSessionHolder => {
  let current: WarmSession | undefined;
  return {
    get: () => current,
    set: (session) => {
      current = session;
    },
    teardown: async () => {
      const session = current;
      if (session === undefined) return;
      current = undefined;
      await deps.runner.abort(session.handle).catch(() => false);
      await session.closeEndpoint().catch(() => undefined);
      await deps.trackRunner(null).catch(() => undefined);
    },
  };
};

const shouldTeardownBefore = (
  session: WarmSession,
  assignment: JobAssignment,
  line: LineDefinition,
): boolean => {
  if (session.orderId !== assignment.order.id) return true;
  const { stationId } = assignment.job;
  if (
    stationId === ESCALATE_STATION ||
    stationId === MECHANIC_STATION ||
    stationId === DELIVER_STATION
  ) {
    return true;
  }
  const station = line.stations.find((entry) => entry.id === stationId);
  if (station?.kind === 'inspection') return false;
  return stationId !== session.stationId;
};

const runJob = async (
  deps: LoopDeps,
  assignment: JobAssignment,
): Promise<void> => {
  const started = deps.clock.now();
  const { job, order } = assignment;
  deps.log(`${order.slug} ${job.stationId} attempt ${job.attempt}`);
  const note = noteFor(deps, assignment);
  await note('claim', `attempt ${job.attempt}`);
  let run: StationRun;
  let caughtError: unknown;
  try {
    const manifest = await loadManifest(deps.fs, deps.repoRoot);
    const line = await loadLine(
      deps.fs,
      deps.repoRoot,
      order.line,
      manifest?.operators,
      deps.fallbackLine,
    );
    const active = deps.warmSession?.get();
    if (
      active !== undefined &&
      shouldTeardownBefore(active, assignment, line)
    ) {
      await deps.warmSession?.teardown();
    }
    deps.activeTarget?.set({ orderId: order.slug, stationId: job.stationId });
    run = await runStation({
      ...deps,
      note,
      assignment,
      manifest,
      line,
    });
  } catch (error) {
    // A stopping Cell reports nothing: the daemon requeues the job once this process is gone.
    if (error instanceof CellStopped || deps.signal.aborted) {
      await deps.warmSession?.teardown();
      await archiveOrNote(deps, assignment, note);
      await archiveError(deps, assignment, error, note);
      return;
    }
    caughtError = error;
    run = {
      outcome: {
        kind: 'env_error',
        detail: error instanceof Error ? error.message : String(error),
      },
    };
  } finally {
    deps.activeTarget?.set(undefined);
  }
  deps.log(`${order.slug} ${job.stationId} -> ${run.outcome.kind}`);
  const seconds = Math.round(Math.max(deps.clock.now() - started, 0) / 1000);
  await note(run.outcome.kind, `${seconds}s ${reasonOf(run.outcome)}`.trim());
  await archiveOrNote(deps, assignment, note);
  if (caughtError !== undefined) {
    await archiveError(deps, assignment, caughtError, note);
  }
  if (job.stationId === DELIVER_STATION && run.outcome.kind === 'passed') {
    await deps.runner
      .closeFinished?.()
      .catch((error: unknown) => note('tab close failed', String(error)));
  }
  if (
    !deliversOf(deps) &&
    (job.stationId === DELIVER_STATION || job.stationId === ESCALATE_STATION)
  ) {
    await writeLocalRun(deps, {
      assignment,
      outcome: run.outcome,
      now: deps.clock.now(),
    }).catch((error: unknown) => note('local run not written', String(error)));
  }
  await recordFailure(deps, assignment, run.outcome).catch((error: unknown) =>
    note('failure not recorded', String(error)),
  );
  await writeRunSummary(deps, assignment, run).catch((error: unknown) =>
    note('summary failed', String(error)),
  );
  await report(deps, job.id, {
    cellId: deps.cellId,
    durationMs: Math.max(deps.clock.now() - started, 0),
    runner: run.agent?.runner,
    model: run.agent?.model,
    session: run.report?.session,
    costUsd: run.report?.costUsd,
    usage: run.report?.usage,
    outcome: redactStrings(run.outcome),
  });
};

export const runCellLoop = async (input: LoopDeps): Promise<void> => {
  const base: LoopDeps = {
    ...input,
    log: (line) => input.log(redactSecrets(line)),
  };
  const warmSession = input.warmSession ?? createWarmSessionHolder(base);
  const deps: LoopDeps = { ...base, warmSession };
  let unreachable = 0;
  try {
    while (!deps.signal.aborted) {
      try {
        const reply = claimJobContract.out[200].parse(
          await deps.api.request('POST', '/cells/claims', {
            cellId: deps.cellId,
          }),
        );
        unreachable = 0;
        if (reply.assignment === null) {
          await deps.clock.sleep(IDLE_MS);
        } else {
          await runJob(deps, reply.assignment);
        }
      } catch (error) {
        if (error instanceof ReportLost) return;
        if (error instanceof ApiUnreachableError) {
          unreachable += 1;
          if (unreachable >= MAX_UNREACHABLE) return;
        } else if (error instanceof ApiError && error.status === 401) {
          return;
        } else {
          deps.log(error instanceof Error ? error.message : String(error));
        }
        await deps.clock.sleep(IDLE_MS);
      }
    }
  } finally {
    await warmSession.teardown();
  }
};
