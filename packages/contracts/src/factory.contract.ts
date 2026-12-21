import { errorResponse } from '@repo/contract-kit/reply';
import type { ZodContract } from '@repo/contract-kit/types';
import { z } from 'zod';
import { orderStatusSchema } from './enums.ts';
import { tokenUsageSchema } from './jobs.contract.ts';

const countSchema = z.number().int().min(0);

const cellEventKindSchema = z.enum([
  'status',
  'turn',
  'foreground',
  'finished',
  'lost',
  'restarted',
]);

const cellEventBodySchema = z.object({
  orderId: z.string().min(1).optional(),
  stationId: z.string().min(1).optional(),
  kind: cellEventKindSchema,
  state: z.string().min(1).optional(),
  turn: z.number().int().min(0).optional(),
  detail: z.string().optional(),
});

const cellViewSchema = z.object({
  cellId: z.string().min(1),
  pid: z.number().int().positive(),
  state: z.enum(['idle', 'running']),
  jobId: z.string().nullable(),
  startedAt: z.string().min(1),
});

const fleetShape = {
  desired: z.number().int().min(0),
  crashLoop: z.boolean(),
  cells: z.array(cellViewSchema),
};

const ordersByStatusSchema = z.object({
  queued: countSchema,
  running: countSchema,
  blocked: countSchema,
  delivered: countSchema,
  merged: countSchema,
  closed: countSchema,
  cancelled: countSchema,
});

const statsTotalsSchema = z.object({
  orders: countSchema,
  ordersByStatus: ordersByStatusSchema,
  jobs: countSchema,
  passedJobs: countSchema,
  failedJobs: countSchema,
  envErrorJobs: countSchema,
  retries: countSchema,
  flakyChecks: countSchema,
  durationMs: countSchema,
  costUsd: z.number().min(0),
  usage: tokenUsageSchema,
  missingCostJobs: countSchema,
  missingUsageJobs: countSchema,
});

const lineStatsSchema = z.object({
  line: z.string().min(1),
  orders: countSchema,
  delivered: countSchema,
  merged: countSchema,
  closed: countSchema,
  blocked: countSchema,
  jobs: countSchema,
  passedJobs: countSchema,
  failedJobs: countSchema,
  envErrorJobs: countSchema,
  passRate: z.number().min(0).max(1).nullable(),
  retries: countSchema,
  flakyChecks: countSchema,
  durationMs: countSchema,
  costUsd: z.number().min(0),
  usage: tokenUsageSchema,
  missingCostJobs: countSchema,
  missingUsageJobs: countSchema,
});

const runnerModelStatsSchema = z.object({
  runner: z.string().nullable(),
  model: z.string().nullable(),
  jobs: countSchema,
  failures: countSchema,
  envErrorJobs: countSchema,
  durationMs: countSchema,
  costUsd: z.number().min(0),
  usage: tokenUsageSchema,
  missingCostJobs: countSchema,
  missingUsageJobs: countSchema,
});

const topOrderStatsSchema = z.object({
  slug: z.string().min(1),
  title: z.string().min(1),
  line: z.string().min(1),
  status: orderStatusSchema,
  jobs: countSchema,
  retries: countSchema,
  durationMs: countSchema,
  costUsd: z.number().min(0),
  usage: tokenUsageSchema,
});

export const healthContract = {
  out: {
    200: z.object({
      code: z.literal(200),
      repoRoot: z.string().min(1),
      pid: z.number().int().positive(),
      ...fleetShape,
    }),
  },
} satisfies ZodContract;

export const scaleCellsContract = {
  in: { body: z.object({ count: z.number().int().min(0).max(32) }) },
  out: {
    200: z.object({ code: z.literal(200), ...fleetShape }),
    409: errorResponse(409, 'invalid_state'),
  },
} satisfies ZodContract;

export const trackRunnerContract = {
  in: {
    body: z.object({
      runner: z
        .object({
          pid: z.number().int().positive(),
          command: z.string().min(1),
        })
        .nullable(),
    }),
  },
  out: { 200: z.object({ code: z.literal(200) }) },
} satisfies ZodContract;

export const recordCellEventContract = {
  in: { body: cellEventBodySchema },
  out: { 200: z.object({ code: z.literal(200) }) },
} satisfies ZodContract;

export const shutdownContract = {
  out: { 200: z.object({ code: z.literal(200) }) },
} satisfies ZodContract;

export const statsQuerySchema = z.object({
  line: z.string().min(1).optional(),
  since: z.string().min(1).optional(),
});

export const statsBodySchema = z.object({
  filters: z.object({
    line: z.string().nullable(),
    since: z.string().nullable(),
    sinceIso: z.string().nullable(),
  }),
  totals: statsTotalsSchema,
  byLine: z.array(lineStatsSchema),
  byRunnerModel: z.array(runnerModelStatsSchema),
  topOrders: z.array(topOrderStatsSchema),
});

export const statsContract = {
  in: { query: statsQuerySchema },
  out: {
    200: statsBodySchema.extend({ code: z.literal(200) }),
    400: errorResponse(400, 'invalid'),
  },
} satisfies ZodContract;

export type StatsQuery = z.infer<typeof statsQuerySchema>;
export type StatsBody = z.infer<typeof statsBodySchema>;
export type StatsTotals = z.infer<typeof statsTotalsSchema>;
export type LineStats = z.infer<typeof lineStatsSchema>;
export type RunnerModelStats = z.infer<typeof runnerModelStatsSchema>;
export type TopOrderStats = z.infer<typeof topOrderStatsSchema>;
export type CellEventKind = z.infer<typeof cellEventKindSchema>;
export type CellEventBody = z.infer<typeof cellEventBodySchema>;
