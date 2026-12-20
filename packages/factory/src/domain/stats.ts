import type {
  LineStats,
  RunnerModelStats,
  StatsBody,
  StatsTotals,
  TopOrderStats,
} from '@repo/contracts/factory.contract';
import type { Incident } from '@repo/contracts/incidents.contract';
import type { Job, JobTokenUsage } from '@repo/contracts/jobs.contract';
import type { Evidence, WorkOrder } from '@repo/contracts/orders.contract';

const TOP_ORDERS_LIMIT = 10;
const ENV_ERROR_MATCH_WINDOW_MS = 1000;
const RELATIVE_SINCE_RE = /^(\d+)([mhdw])$/;
const ISO_DATE_PREFIX_RE = /^\d{4}-\d{2}-\d{2}/;
const UNIT_MS: Record<'m' | 'h' | 'd' | 'w', number> = {
  m: 60_000,
  h: 3_600_000,
  d: 86_400_000,
  w: 604_800_000,
};

type JobMetrics = {
  jobs: number;
  passedJobs: number;
  failedJobs: number;
  envErrorJobs: number;
  retries: number;
  durationMs: number;
  costUsd: number;
  usage: JobTokenUsage;
  missingCostJobs: number;
  missingUsageJobs: number;
};

type LineBucket = JobMetrics & {
  line: string;
  orders: number;
  delivered: number;
  merged: number;
  closed: number;
  blocked: number;
  flakyChecks: number;
};

type RunnerModelBucket = JobMetrics & {
  runner: string | null;
  model: string | null;
};

type OrderBucket = {
  slug: string;
  title: string;
  line: string;
  status: WorkOrder['status'];
  jobs: number;
  retries: number;
  durationMs: number;
  costUsd: number;
  usage: JobTokenUsage;
};

export type StatsStep = {
  orderId: string;
  evidence: readonly Evidence[] | null;
};

export type StatsInput = {
  orders: readonly WorkOrder[];
  jobs: readonly Job[];
  incidents: readonly Incident[];
  steps?: readonly StatsStep[];
  line?: string;
  since?: string;
  sinceIso?: string | null;
};

const emptyUsage = (): JobTokenUsage => ({
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
});

const emptyMetrics = (): JobMetrics => ({
  jobs: 0,
  passedJobs: 0,
  failedJobs: 0,
  envErrorJobs: 0,
  retries: 0,
  durationMs: 0,
  costUsd: 0,
  usage: emptyUsage(),
  missingCostJobs: 0,
  missingUsageJobs: 0,
});

const emptyOrdersByStatus = (): StatsTotals['ordersByStatus'] => ({
  queued: 0,
  running: 0,
  blocked: 0,
  delivered: 0,
  merged: 0,
  closed: 0,
  cancelled: 0,
});

const roundUsd = (value: number): number =>
  Math.round(value * 1_000_000) / 1_000_000;

const isAtOrAfter = (timestamp: string, cutoffIso: string): boolean => {
  const valueMs = Date.parse(timestamp);
  const cutoffMs = Date.parse(cutoffIso);
  if (Number.isNaN(valueMs) || Number.isNaN(cutoffMs)) {
    return timestamp >= cutoffIso;
  }
  return valueMs >= cutoffMs;
};

const stepKey = (orderId: string, stepId: string): string =>
  `${orderId}\0${stepId}`;

const matchesEnvError = (
  finishedAt: string | null,
  incidentTimes: readonly number[] | undefined,
): boolean => {
  if (finishedAt === null || incidentTimes === undefined) return false;
  const finishedMs = Date.parse(finishedAt);
  if (Number.isNaN(finishedMs)) return false;
  return incidentTimes.some(
    (createdMs) =>
      createdMs >= finishedMs &&
      createdMs - finishedMs <= ENV_ERROR_MATCH_WINDOW_MS,
  );
};

const addUsage = (target: JobTokenUsage, usage: JobTokenUsage): void => {
  target.inputTokens += usage.inputTokens;
  target.outputTokens += usage.outputTokens;
  target.cacheReadTokens += usage.cacheReadTokens;
  target.cacheWriteTokens += usage.cacheWriteTokens;
};

const addJobToMetrics = (
  target: JobMetrics,
  job: Job,
  isEnvError: boolean,
): void => {
  target.jobs += 1;
  if (job.status === 'completed') {
    target.passedJobs += 1;
  } else if (job.status === 'failed') {
    if (isEnvError) {
      target.envErrorJobs += 1;
    } else {
      target.failedJobs += 1;
    }
  }
  if (job.attempt > 1) target.retries += 1;
  if (job.durationMs !== null) target.durationMs += job.durationMs;
  if (job.costUsd === null) {
    target.missingCostJobs += 1;
  } else {
    target.costUsd += job.costUsd;
  }
  if (job.usage === null) {
    target.missingUsageJobs += 1;
  } else {
    addUsage(target.usage, job.usage);
  }
};

const compareByCostThenDuration = (
  a: { costUsd: number; durationMs: number },
  b: { costUsd: number; durationMs: number },
): number => b.costUsd - a.costUsd || b.durationMs - a.durationMs;

export const parseSince = (value: string, now: Date): string | null => {
  const trimmed = value.trim();
  const relMatch = RELATIVE_SINCE_RE.exec(trimmed);
  if (relMatch !== null) {
    const amount = Number(relMatch[1]);
    const unit = relMatch[2] as 'm' | 'h' | 'd' | 'w';
    if (!Number.isSafeInteger(amount) || amount <= 0) return null;
    return new Date(now.getTime() - amount * UNIT_MS[unit]).toISOString();
  }
  if (!ISO_DATE_PREFIX_RE.test(trimmed)) return null;
  const parsed = Date.parse(trimmed);
  if (Number.isNaN(parsed)) return null;
  return new Date(parsed).toISOString();
};

export const computeStats = (input: StatsInput): StatsBody => {
  const lineFilter = input.line ?? null;
  const since = input.since ?? null;
  const sinceIso = input.sinceIso ?? null;

  const envErrorTimes = new Map<string, number[]>();
  for (const incident of input.incidents) {
    if (incident.reason !== 'env_error' || incident.stepId === null) continue;
    const createdMs = Date.parse(incident.createdAt);
    if (Number.isNaN(createdMs)) continue;
    const key = stepKey(incident.orderId, incident.stepId);
    const list = envErrorTimes.get(key);
    if (list === undefined) {
      envErrorTimes.set(key, [createdMs]);
    } else {
      list.push(createdMs);
    }
  }

  const lineOrders = input.orders.filter(
    (order) => lineFilter === null || order.line === lineFilter,
  );
  const lineOrderIds = new Set(lineOrders.map((order) => order.id));

  const matchedJobs = input.jobs.filter(
    (job) =>
      lineOrderIds.has(job.orderId) &&
      (sinceIso === null || isAtOrAfter(job.startedAt, sinceIso)),
  );
  const orderIdsWithJobs = new Set(matchedJobs.map((job) => job.orderId));

  const matchedOrders =
    sinceIso === null
      ? lineOrders
      : lineOrders.filter(
          (order) =>
            isAtOrAfter(order.createdAt, sinceIso) ||
            orderIdsWithJobs.has(order.id),
        );

  const totalsMetrics = emptyMetrics();
  let flakyChecks = 0;
  const ordersByStatus = emptyOrdersByStatus();
  const lineBuckets = new Map<string, LineBucket>();
  const runnerBuckets = new Map<string, RunnerModelBucket>();
  const orderBuckets = new Map<string, OrderBucket>();

  const ensureLine = (line: string): LineBucket => {
    const existing = lineBuckets.get(line);
    if (existing !== undefined) return existing;
    const created: LineBucket = {
      line,
      orders: 0,
      delivered: 0,
      merged: 0,
      closed: 0,
      blocked: 0,
      flakyChecks: 0,
      ...emptyMetrics(),
    };
    lineBuckets.set(line, created);
    return created;
  };

  for (const order of matchedOrders) {
    ordersByStatus[order.status] += 1;
    const lineBucket = ensureLine(order.line);
    lineBucket.orders += 1;
    if (order.status === 'delivered') lineBucket.delivered += 1;
    if (order.status === 'merged') lineBucket.merged += 1;
    if (order.status === 'closed') lineBucket.closed += 1;
    if (order.status === 'blocked') lineBucket.blocked += 1;

    orderBuckets.set(order.id, {
      slug: order.slug,
      title: order.title,
      line: order.line,
      status: order.status,
      jobs: 0,
      retries: 0,
      durationMs: 0,
      costUsd: 0,
      usage: emptyUsage(),
    });
  }

  for (const job of matchedJobs) {
    const orderBucket = orderBuckets.get(job.orderId);
    if (orderBucket === undefined) continue;

    const isEnvError =
      job.status === 'failed' &&
      matchesEnvError(
        job.finishedAt,
        envErrorTimes.get(stepKey(job.orderId, job.stepId)),
      );

    addJobToMetrics(totalsMetrics, job, isEnvError);
    addJobToMetrics(ensureLine(orderBucket.line), job, isEnvError);

    const rmKey = `${job.runner ?? ''}\0${job.model ?? ''}`;
    let rmBucket = runnerBuckets.get(rmKey);
    if (rmBucket === undefined) {
      rmBucket = {
        runner: job.runner,
        model: job.model,
        ...emptyMetrics(),
      };
      runnerBuckets.set(rmKey, rmBucket);
    }
    addJobToMetrics(rmBucket, job, isEnvError);

    orderBucket.jobs += 1;
    if (job.attempt > 1) orderBucket.retries += 1;
    if (job.durationMs !== null) orderBucket.durationMs += job.durationMs;
    if (job.costUsd !== null) orderBucket.costUsd += job.costUsd;
    if (job.usage !== null) addUsage(orderBucket.usage, job.usage);
  }

  for (const step of input.steps ?? []) {
    const orderBucket = orderBuckets.get(step.orderId);
    if (orderBucket === undefined || step.evidence === null) continue;
    const flaky = step.evidence.filter((entry) => entry.flaky === true).length;
    if (flaky === 0) continue;
    flakyChecks += flaky;
    ensureLine(orderBucket.line).flakyChecks += flaky;
  }

  const byLine: LineStats[] = [...lineBuckets.values()]
    .map((bucket) => {
      const terminal =
        bucket.passedJobs + bucket.failedJobs + bucket.envErrorJobs;
      return {
        ...bucket,
        costUsd: roundUsd(bucket.costUsd),
        passRate: terminal === 0 ? null : bucket.passedJobs / terminal,
      };
    })
    .sort(
      (a, b) => compareByCostThenDuration(a, b) || a.line.localeCompare(b.line),
    );

  const byRunnerModel: RunnerModelStats[] = [...runnerBuckets.values()]
    .map((bucket) => ({
      runner: bucket.runner,
      model: bucket.model,
      jobs: bucket.jobs,
      failures: bucket.failedJobs + bucket.envErrorJobs,
      envErrorJobs: bucket.envErrorJobs,
      durationMs: bucket.durationMs,
      costUsd: roundUsd(bucket.costUsd),
      usage: bucket.usage,
      missingCostJobs: bucket.missingCostJobs,
      missingUsageJobs: bucket.missingUsageJobs,
    }))
    .sort(
      (a, b) =>
        compareByCostThenDuration(a, b) ||
        b.jobs - a.jobs ||
        (a.runner ?? '').localeCompare(b.runner ?? '') ||
        (a.model ?? '').localeCompare(b.model ?? ''),
    );

  const topOrders: TopOrderStats[] = [...orderBuckets.values()]
    .map((bucket) => ({
      ...bucket,
      costUsd: roundUsd(bucket.costUsd),
    }))
    .sort(
      (a, b) => compareByCostThenDuration(a, b) || a.slug.localeCompare(b.slug),
    )
    .slice(0, TOP_ORDERS_LIMIT);

  return {
    filters: { line: lineFilter, since, sinceIso },
    totals: {
      orders: matchedOrders.length,
      ordersByStatus,
      ...totalsMetrics,
      flakyChecks,
      costUsd: roundUsd(totalsMetrics.costUsd),
    },
    byLine,
    byRunnerModel,
    topOrders,
  };
};
