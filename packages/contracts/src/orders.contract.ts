import {
  idParams,
  pageOut,
  paginationIn,
  slugSchema,
  titleSchema,
} from '@repo/contract-kit/fields';
import { errorResponse } from '@repo/contract-kit/reply';
import type { ZodContract } from '@repo/contract-kit/types';
import { z } from 'zod';
import {
  evidenceKindSchema,
  orderPrioritySchema,
  orderStatusSchema,
  orderTypeSchema,
  prOutcomeSchema,
  stepStatusSchema,
} from './enums.ts';

/** What a passed station proved: a gate command, or the audit verdict, at a commit. */
export const evidenceSchema = z.object({
  kind: evidenceKindSchema,
  name: z.string().min(1),
  commit: z.string().min(1),
  flaky: z.boolean().optional(),
  retries: z.number().int().min(0).optional(),
});

export const orderStepSchema = z.object({
  id: z.string().min(1),
  orderId: z.string().min(1),
  stationId: z.string().min(1),
  status: stepStatusSchema,
  attemptsUsed: z.number().int().min(0),
  maxAttempts: z.number().int().min(1),
  startedAt: z.string().nullable(),
  finishedAt: z.string().nullable(),
});

export const workOrderSchema = z.object({
  id: z.string().min(1),
  slug: slugSchema,
  title: titleSchema,
  body: z.string(),
  line: z.string().min(1),
  type: orderTypeSchema.nullable(),
  priority: orderPrioritySchema,
  status: orderStatusSchema,
  parentSlug: slugSchema.nullable(),
  planId: z.string().min(1).nullable(),
  prUrl: z.url().nullable(),
  prNumber: z.number().int().positive().nullable(),
  prOutcome: prOutcomeSchema.nullable(),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
  startedAt: z.string().nullable(),
  deliveredAt: z.string().nullable(),
  mergedAt: z.string().nullable(),
});

export const waitingOnSchema = z
  .object({ slug: slugSchema, status: orderStatusSchema })
  .nullable();

export const listOrdersContract = {
  in: {
    query: paginationIn.extend({
      status: orderStatusSchema.optional(),
      planId: z.string().min(1).optional(),
    }),
  },
  out: {
    200: pageOut(workOrderSchema.extend({ waitingOn: waitingOnSchema })),
  },
} satisfies ZodContract;

export const cancelOrderContract = {
  in: { params: idParams },
  out: {
    200: z.object({ code: z.literal(200), order: workOrderSchema }),
    404: errorResponse(404, 'not_found'),
    409: errorResponse(409, 'invalid_state'),
  },
} satisfies ZodContract;

export const importOrdersContract = {
  in: {
    body: z.object({
      orders: z.array(
        z.object({
          slug: slugSchema,
          title: titleSchema,
          body: z.string(),
          line: z.string().min(1),
          type: orderTypeSchema.nullable().default(null),
          priority: orderPrioritySchema.default('medium'),
          parentSlug: slugSchema.nullable().default(null),
          planId: z.string().min(1).nullable().default(null),
        }),
      ),
    }),
  },
  out: {
    200: z.object({
      code: z.literal(200),
      imported: z.number().int().min(0),
      skipped: z.number().int().min(0),
    }),
    422: z.union([
      errorResponse(422, 'invalid_order_graph'),
      errorResponse(422, 'secret_found'),
    ]),
  },
} satisfies ZodContract;

export const syncPrsContract = {
  in: {
    body: z.object({
      updates: z.array(
        z.object({
          slug: slugSchema,
          outcome: z.enum(['merged', 'closed']),
        }),
      ),
    }),
  },
  out: {
    200: z.object({
      code: z.literal(200),
      updated: z.array(
        z.object({ slug: slugSchema, status: orderStatusSchema }),
      ),
      skipped: z.array(z.string()),
    }),
  },
} satisfies ZodContract;

export type Evidence = z.infer<typeof evidenceSchema>;
export type OrderStep = z.infer<typeof orderStepSchema>;
export type WorkOrder = z.infer<typeof workOrderSchema>;
export type WaitingOn = z.infer<typeof waitingOnSchema>;
