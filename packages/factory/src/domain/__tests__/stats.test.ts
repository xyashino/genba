import { describe, expect, it } from 'vitest';
import type {
  OrderStatus,
  StepStatus,
  TriageOwner,
} from '@repo/contracts/enums';
import { computeStats } from '../stats.ts';
import type { StatsInput, StatsStep } from '../stats.ts';

const passedRun = (orderId: string, attemptsUsed = 1): StatsStep[] => [
  { orderId, stationId: 'build', status: 'passed', attemptsUsed },
  { orderId, stationId: 'quality-gate', status: 'passed', attemptsUsed: 1 },
  { orderId, stationId: 'deliver', status: 'passed', attemptsUsed: 1 },
];

const orderOf = (id: string, status: OrderStatus) => ({ id, status });

const inputOf = (parts: Partial<StatsInput> = {}): StatsInput => ({
  orders: [],
  steps: [],
  incidents: [],
  ...parts,
});

const incidentOf = (orderId: string, triageOwner: TriageOwner) => ({
  orderId,
  triageOwner,
});

const stepOf = (
  orderId: string,
  stationId: string,
  status: StepStatus,
  attemptsUsed = 1,
): StatsStep => ({ orderId, stationId, status, attemptsUsed });

describe('factory stats', () => {
  it('reports null rates when no order has shipped or merged', () => {
    const stats = computeStats(
      inputOf({
        orders: [orderOf('a', 'queued'), orderOf('b', 'running')],
      }),
    );

    expect(stats).toEqual({
      orders: {
        total: 2,
        queued: 1,
        running: 1,
        blocked: 0,
        delivered: 0,
        merged: 0,
        closed: 0,
        cancelled: 0,
      },
      firstPassYield: null,
      autonomousRate: null,
      mergeRate: null,
    });
  });

  it('counts an order with clean first attempts as first-pass and autonomous', () => {
    const stats = computeStats(
      inputOf({
        orders: [orderOf('a', 'delivered')],
        steps: passedRun('a'),
      }),
    );

    expect(stats.firstPassYield).toBe(1);
    expect(stats.autonomousRate).toBe(1);
  });

  it('counts an order with a retried step against first-pass yield only', () => {
    const stats = computeStats(
      inputOf({
        orders: [orderOf('a', 'merged')],
        steps: passedRun('a', 2),
      }),
    );

    expect(stats.firstPassYield).toBe(0);
    expect(stats.autonomousRate).toBe(1);
  });

  it('ignores side steps and skipped steps when judging first-pass', () => {
    const stats = computeStats(
      inputOf({
        orders: [orderOf('a', 'delivered')],
        steps: [
          ...passedRun('a'),
          stepOf('a', 'audit', 'skipped', 0),
          stepOf('a', 'mechanic', 'passed', 2),
        ],
      }),
    );

    expect(stats.firstPassYield).toBe(1);
  });

  it('keeps a mechanic-recovered order first-pass-failed but autonomous', () => {
    const stats = computeStats(
      inputOf({
        orders: [orderOf('a', 'merged')],
        steps: passedRun('a'),
        incidents: [incidentOf('a', 'mechanic')],
      }),
    );

    expect(stats.firstPassYield).toBe(0);
    expect(stats.autonomousRate).toBe(1);
  });

  it('counts a supervisor-escalated order against autonomous rate', () => {
    const stats = computeStats(
      inputOf({
        orders: [orderOf('a', 'delivered'), orderOf('b', 'delivered')],
        steps: [...passedRun('a'), ...passedRun('b')],
        incidents: [incidentOf('a', 'supervisor')],
      }),
    );

    expect(stats.autonomousRate).toBe(0.5);
    expect(stats.firstPassYield).toBe(0.5);
  });

  it('leaves blocked and cancelled orders out of every rate', () => {
    const stats = computeStats(
      inputOf({
        orders: [orderOf('a', 'blocked'), orderOf('b', 'cancelled')],
        steps: [...passedRun('a', 3), ...passedRun('b', 3)],
        incidents: [incidentOf('a', 'supervisor')],
      }),
    );

    expect(stats.firstPassYield).toBeNull();
    expect(stats.autonomousRate).toBeNull();
    expect(stats.orders).toMatchObject({ total: 2, blocked: 1, cancelled: 1 });
  });

  it('computes merge rate from merged and closed outcomes', () => {
    const stats = computeStats(
      inputOf({
        orders: [
          orderOf('a', 'merged'),
          orderOf('b', 'merged'),
          orderOf('c', 'closed'),
          orderOf('d', 'delivered'),
        ],
      }),
    );

    expect(stats.mergeRate).toBeCloseTo(2 / 3);
  });

  it('reports merge rate null when nothing merged or closed yet', () => {
    const stats = computeStats(
      inputOf({
        orders: [orderOf('a', 'delivered')],
        steps: passedRun('a'),
      }),
    );

    expect(stats.mergeRate).toBeNull();
  });

  it('reports zero merge rate when every order closed unmerged', () => {
    const stats = computeStats(
      inputOf({
        orders: [orderOf('a', 'closed')],
        steps: passedRun('a'),
      }),
    );

    expect(stats.mergeRate).toBe(0);
  });
});
