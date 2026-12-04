import { claimJobContract } from '@repo/contracts/jobs.contract';
import type { JobAssignment, RunnerQuota } from '@repo/contracts/jobs.contract';
import { orderBranchOf } from '@repo/line/branch';
import type { LineDefinition } from '@repo/line/line';
import { operatorOf } from '@repo/line/line';
import type { RepoManifest } from '@repo/line/manifest';
import { checkRunnerQuota } from '@repo/line/quota';
import { MECHANIC_STATION, isSideStation } from '@repo/line/stations';
import { knownCostUsd } from '../../../domain/budget.ts';
import {
  budgetExceededDecision,
  nextStationId,
  rankCandidates,
} from '../../../domain/schedule.ts';
import { applyDecision } from '../../orders/apply-decision.ts';
import type { StoredOrder } from '../../ports/store.port.ts';
import type { FactoryContext } from '../../core/context.ts';
import { Forbidden } from '../../core/error-handling.ts';
import { cellProcedure } from '../../core/procedure.ts';
import { nowOf } from '../../core/context.ts';

type Runnable = {
  order: StoredOrder;
  stationId: string;
  /** null when the station runs no agent, so no runner gate applies */
  runner: string | null;
};

type ClaimOutcome = {
  assignment: JobAssignment | null;
  blockedReason?: 'insufficient_usage';
};

const runnerOf = (
  line: LineDefinition,
  manifest: RepoManifest,
  stationId: string,
): string | null => {
  if (stationId === MECHANIC_STATION) {
    return (line.mechanic ?? manifest.mechanic).runner;
  }
  const station = line.stations.find((entry) => entry.id === stationId);
  return station?.kind === 'operator' ? operatorOf(line, station).runner : null;
};

function* runnablesOf(
  context: FactoryContext,
  manifest: RepoManifest,
): Generator<Runnable> {
  const orders = context.store.listOrders();
  const bySlug = new Map(orders.map((order) => [order.slug, order]));
  const busy = new Set(context.store.activeJobs().map((job) => job.orderId));
  const ranked = rankCandidates(
    orders
      .filter((order) => !busy.has(order.id))
      .map((order) => ({
        ...order,
        parentStatus:
          order.parentSlug === null
            ? null
            : (bySlug.get(order.parentSlug)?.status ?? null),
      })),
  );
  for (const candidate of ranked) {
    const line = context.lineOf(candidate.line);
    const stationId = nextStationId(line, context.store.stepsOf(candidate.id));
    if (stationId !== null) {
      yield {
        order: bySlug.get(candidate.slug)!,
        stationId,
        runner: runnerOf(line, manifest, stationId),
      };
    }
  }
}

// A child stacks on its parent's branch until the parent is merged.
const parentBranchOf = (
  context: FactoryContext,
  order: StoredOrder,
): string | null => {
  if (order.parentSlug === null) return null;
  const parent = context.store.findOrder(order.parentSlug);
  return parent?.status === 'delivered' ? orderBranchOf(parent.slug) : null;
};

const incidentOf = (
  context: FactoryContext,
  orderId: string,
): JobAssignment['incident'] => {
  const open = context.store.openIncidentOf(orderId);
  if (open === undefined) return null;
  const stationId =
    context.store.stepsOf(orderId).find((step) => step.id === open.stepId)
      ?.stationId ?? null;
  const { id, reason, summary, diagnosis } = open;
  return { id, reason, stationId, summary, diagnosis };
};

const overBudgetOf = (
  context: FactoryContext,
  order: StoredOrder,
  capUsd: number | undefined,
): string | null => {
  if (capUsd === undefined) return null;
  const spent = knownCostUsd(
    context.store.jobsOf(order.id).map((job) => job.costUsd),
  );
  return spent >= capUsd
    ? `order cost $${spent.toFixed(2)} reached the $${capUsd.toFixed(2)} cap`
    : null;
};

const startJob = (
  context: FactoryContext,
  cellId: string,
  order: StoredOrder,
  stationId: string,
): JobAssignment => {
  const step = context.store
    .stepsOf(order.id)
    .find((entry) => entry.stationId === stationId)!;
  const at = nowOf(context);
  const attempt = step.attemptsUsed + 1;
  context.store.updateStep(step.id, {
    status: 'running',
    attemptsUsed: attempt,
    startedAt: at,
    finishedAt: null,
  });
  const job = {
    id: context.newId('job'),
    orderId: order.id,
    stepId: step.id,
    cellId,
    stationId,
    attempt,
    status: 'running' as const,
    runner: null,
    model: null,
    tier: null,
    durationMs: null,
    session: null,
    costUsd: null,
    usage: null,
    summary: null,
    startedAt: at,
    finishedAt: null,
  };
  context.store.insertJob(job);
  // Side jobs read the worktree of the failed attempt, so they never recreate it.
  const fresh = order.resetWorktree && !isSideStation(stationId);
  context.store.updateOrder(order.id, {
    status: 'running',
    updatedAt: at,
    startedAt: order.startedAt ?? at,
  });
  context.publish({
    type: 'job_started',
    at,
    order: order.slug,
    station: stationId,
    detail: `attempt ${attempt} on ${cellId}`,
  });
  const incident =
    stationId === MECHANIC_STATION || isSideStation(stationId)
      ? incidentOf(context, order.id)
      : null;
  return {
    job,
    order: context.store.findOrder(order.id)!,
    steps: context.store.stepsOf(order.id),
    jobs: context.store.jobsOf(order.id),
    parentBranch: parentBranchOf(context, order),
    freshWorktree: fresh,
    feedback: step.feedback,
    incident,
  };
};

// The cost cap is permanent, so it is checked before the quota, which recovers on its own.
const claimJob = (
  context: FactoryContext,
  cellId: string,
  quotas: readonly RunnerQuota[],
): ClaimOutcome =>
  context.store.transaction(() => {
    const manifest = context.manifest();
    const { minRemainingUsagePct, maxOrderCostUsd } = manifest.defaults;
    let quotaBlocked = false;
    for (const { order, stationId, runner } of runnablesOf(context, manifest)) {
      const overBudget =
        runner === null ? null : overBudgetOf(context, order, maxOrderCostUsd);
      if (overBudget !== null) {
        applyDecision(
          context,
          order,
          budgetExceededDecision(stationId, overBudget),
        );
        continue;
      }
      if (
        runner !== null &&
        !checkRunnerQuota(runner, quotas, minRemainingUsagePct).allowed
      ) {
        quotaBlocked = true;
        continue;
      }
      return { assignment: startJob(context, cellId, order, stationId) };
    }
    return quotaBlocked
      ? { assignment: null, blockedReason: 'insufficient_usage' }
      : { assignment: null };
  });

export const claimJobProcedure = cellProcedure(claimJobContract)((
  { body: { cellId, quotas } },
  ctx,
) => {
  if (ctx.principal.cellId !== cellId) {
    throw new Forbidden('token of another Cell');
  }
  if (ctx.supervisor.isStopping(cellId)) {
    return { code: 200 as const, assignment: null };
  }
  return { code: 200 as const, ...claimJob(ctx, cellId, quotas) };
});
