import { Database } from 'bun:sqlite';
import { mkdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { incidentSchema } from '@repo/contracts/incidents.contract';
import type { Incident } from '@repo/contracts/incidents.contract';
import { jobSchema } from '@repo/contracts/jobs.contract';
import {
  orderStepSchema,
  workOrderSchema,
} from '@repo/contracts/orders.contract';
import type { OrderStep, WorkOrder } from '@repo/contracts/orders.contract';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createSqliteStore } from '#adapters/sqlite/store.ts';
import { openGenbaDb } from '#db/client.ts';
import { events, incidents, jobs, orderSteps, orders } from '#db/schema.ts';
import { tempDir } from '../support/temp-dir.ts';

const AT = '2026-11-27T10:00:00.000Z';

const order: WorkOrder = {
  id: 'o1',
  slug: 'add-login',
  title: 'Add login',
  body: 'body',
  line: 'standard',
  type: null,
  priority: 'high',
  status: 'merged',
  parentSlug: 'add-users',
  planId: 'auth',
  prUrl: 'https://github.com/acme/app/pull/7',
  prNumber: 7,
  prOutcome: 'merged',
  createdAt: AT,
  updatedAt: AT,
  startedAt: AT,
  deliveredAt: AT,
  mergedAt: AT,
};

const step: OrderStep = {
  id: 's1',
  orderId: 'o1',
  stationId: 'build',
  status: 'passed',
  attemptsUsed: 1,
  maxAttempts: 3,
  startedAt: AT,
  finishedAt: AT,
};

const jobRow = {
  id: 'j1',
  orderId: 'o1',
  stepId: 's1',
  cellId: 'cell-1',
  stationId: 'build',
  attempt: 1,
  status: 'completed' as const,
  runner: 'claude',
  model: 'sonnet',
  tier: 'strong' as const,
  durationMs: 1200,
  session: {
    id: 'sess-1',
    url: 'https://claude.ai/code/session_01abc',
    command: 'claude --resume sess-1',
  },
  costUsd: 0.14,
  usage: {
    inputTokens: 100,
    outputTokens: 50,
    cacheReadTokens: 20,
    cacheWriteTokens: 0,
  },
  summary: null,
  startedAt: AT,
  finishedAt: AT,
};

const incident: Incident = {
  id: 'i1',
  orderId: 'o1',
  stepId: 's1',
  reason: 'step_retries_exhausted',
  triageOwner: 'supervisor',
  summary: 'gate red',
  diagnosis: 'flaky test',
  issueUrl: 'https://github.com/acme/app/issues/8',
  draftPrUrl: 'https://github.com/acme/app/pull/7',
  resolution: 'escalate',
  createdAt: AT,
  resolvedAt: AT,
};

const dbPath = (): string => join(tempDir('db'), '.genba-local', 'genba.db');

const seeded = (path = dbPath()) => {
  const db = openGenbaDb(path);
  db.insert(orders).values(order).run();
  db.insert(orderSteps).values(step).run();
  db.insert(jobs).values(jobRow).run();
  db.insert(incidents).values(incident).run();
  return db;
};

describe('genba database', () => {
  it('creates a private WAL database in a new folder', () => {
    const path = dbPath();

    openGenbaDb(path);

    const mode = new Database(path).query('PRAGMA journal_mode').get();
    expect(mode).toEqual({ journal_mode: 'wal' });
    expect(statSync(path).mode & 0o777).toBe(0o600);
  });

  it('round-trips orders, steps, and incidents with forge links', () => {
    const db = seeded();

    expect(workOrderSchema.parse(db.select().from(orders).get())).toEqual(
      order,
    );
    expect(orderStepSchema.parse(db.select().from(orderSteps).get())).toEqual(
      step,
    );
    expect(incidentSchema.parse(db.select().from(incidents).get())).toEqual(
      incident,
    );
  });

  it('round-trips an order with a conventional type', () => {
    const db = openGenbaDb(dbPath());
    const typed: WorkOrder = { ...order, id: 'o-typed', type: 'fix' };

    db.insert(orders).values(typed).run();

    expect(workOrderSchema.parse(db.select().from(orders).get())).toEqual(
      typed,
    );
  });

  it('upgrades a pre-0005 orders table with a nullable type column', () => {
    const path = dbPath();
    mkdirSync(dirname(path), { recursive: true });
    const raw = new Database(path, { create: true });
    raw.exec(`
      CREATE TABLE orders (
        id text PRIMARY KEY NOT NULL,
        slug text NOT NULL,
        title text NOT NULL,
        body text NOT NULL,
        line text NOT NULL,
        priority text NOT NULL,
        status text NOT NULL,
        parent_slug text,
        plan_id text,
        pr_url text,
        pr_number integer,
        pr_outcome text,
        created_at text NOT NULL,
        updated_at text NOT NULL,
        started_at text,
        delivered_at text,
        merged_at text,
        reset_worktree integer DEFAULT false NOT NULL
      );
      CREATE TABLE __drizzle_migrations (
        id integer PRIMARY KEY AUTOINCREMENT NOT NULL,
        hash text NOT NULL,
        created_at numeric
      );
    `);
    const tags = [1795737600000, 1795737660000, 1795737720000, 1795737780000];
    for (const [index, createdAt] of tags.entries()) {
      raw
        .query(
          'INSERT INTO __drizzle_migrations (hash, created_at) VALUES (?, ?)',
        )
        .run(`h${index}`, createdAt);
    }
    raw
      .query(
        `INSERT INTO orders (id, slug, title, body, line, priority, status, created_at, updated_at, reset_worktree)
         VALUES ('old-1', 'old-order', 'Old', 'body', 'standard', 'medium', 'queued', ?, ?, 0)`,
      )
      .run(AT, AT);
    raw.close();

    const db = openGenbaDb(path);

    const row = db.select().from(orders).get();
    expect(row?.type).toBeNull();
    expect(workOrderSchema.parse(row).slug).toBe('old-order');
  });

  it('round-trips the evidence a passed step recorded', () => {
    const db = seeded();
    const evidence = [
      { kind: 'check' as const, name: 'make test', commit: 'abc1234' },
      { kind: 'audit' as const, name: 'audit', commit: 'abc1234' },
    ];

    db.update(orderSteps)
      .set({ evidence })
      .where(eq(orderSteps.id, 's1'))
      .run();

    expect(db.select().from(orderSteps).get()?.evidence).toEqual(evidence);
  });

  it('round-trips job runner details', () => {
    const db = seeded();

    const row = db.select().from(jobs).get()!;

    expect(row).toEqual(jobRow);
    expect(jobSchema.parse(row)).toMatchObject({ runner: 'claude' });
  });

  it('keeps data when reopened', () => {
    const path = dbPath();
    seeded(path);

    const reopened = openGenbaDb(path);

    expect(reopened.select().from(orders).all()).toHaveLength(1);
  });

  it('refuses a duplicate slug and an orphan job', () => {
    const db = seeded();

    expect(() =>
      db
        .insert(orders)
        .values({ ...order, id: 'o2' })
        .run(),
    ).toThrow();
    expect(() =>
      db
        .insert(jobs)
        .values({ ...jobRow, id: 'j2', orderId: 'nope' })
        .run(),
    ).toThrow();
  });

  it('removes steps, jobs, and incidents with their order', () => {
    const db = seeded();

    db.delete(orders).where(eq(orders.id, 'o1')).run();

    expect(db.select().from(orderSteps).all()).toEqual([]);
    expect(db.select().from(jobs).all()).toEqual([]);
    expect(db.select().from(incidents).all()).toEqual([]);
  });

  it('persists events with monotonic seq across reopen and rejects duplicate ids', () => {
    const path = dbPath();
    const store = createSqliteStore(path);

    const first = store.appendEvent({
      id: 'evt-1',
      type: 'order',
      payload: { type: 'order', at: AT, order: 'add-login' },
      occurredAt: AT,
    });
    const second = store.appendEvent({
      id: 'evt-2',
      type: 'job_started',
      payload: {
        type: 'job_started',
        at: AT,
        order: 'add-login',
        station: 'build',
      },
      occurredAt: AT,
    });
    const third = store.appendEvent({
      id: 'evt-3',
      type: 'job_finished',
      payload: {
        type: 'job_finished',
        at: AT,
        order: 'add-login',
        station: 'build',
      },
      occurredAt: AT,
    });

    expect(first.seq).toBe(1);
    expect(second.seq).toBe(2);
    expect(third.seq).toBe(3);
    expect(() =>
      store.appendEvent({
        id: 'evt-1',
        type: 'order',
        payload: { type: 'order', at: AT },
        occurredAt: AT,
      }),
    ).toThrow();
    store.close();

    const reopened = createSqliteStore(path);
    expect(reopened.eventsSince(0, 2)).toEqual([first, second]);
    expect(reopened.eventsSince(1)).toEqual([second, third]);
    expect(reopened.eventsSince(3)).toEqual([]);
    reopened.close();
  });

  it('round-trips an event row through the drizzle schema', () => {
    const db = seeded();
    const payload = { type: 'order', at: AT, order: 'add-login' };

    db.insert(events)
      .values({ id: 'evt-raw', type: 'order', payload, occurredAt: AT })
      .run();

    expect(db.select().from(events).get()).toEqual({
      seq: 1,
      id: 'evt-raw',
      type: 'order',
      payload,
      occurredAt: AT,
    });
  });
});
