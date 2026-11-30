import type {
  OrderStatus,
  StepStatus,
  TriageOwner,
} from '@repo/contracts/enums';
import { isSideStation } from '@repo/line/stations';

const SHIPPED: readonly OrderStatus[] = ['delivered', 'merged', 'closed'];

export type StatsOrder = { id: string; status: OrderStatus };

export type StatsStep = {
  orderId: string;
  stationId: string;
  status: StepStatus;
  attemptsUsed: number;
};

export type StatsIncident = { orderId: string; triageOwner: TriageOwner };

export type StatsInput = {
  orders: readonly StatsOrder[];
  steps: readonly StatsStep[];
  incidents: readonly StatsIncident[];
};

export type FactoryStats = {
  orders: Record<OrderStatus, number> & { total: number };
  firstPassYield: number | null;
  autonomousRate: number | null;
  mergeRate: number | null;
};

const rateOf = (hits: number, total: number): number | null =>
  total === 0 ? null : hits / total;

const ranStep = (step: StatsStep): boolean =>
  !isSideStation(step.stationId) &&
  step.status !== 'pending' &&
  step.status !== 'skipped';

const countByStatus = (
  orders: readonly StatsOrder[],
): Record<OrderStatus, number> => {
  const counts: Record<OrderStatus, number> = {
    queued: 0,
    running: 0,
    blocked: 0,
    delivered: 0,
    merged: 0,
    closed: 0,
    cancelled: 0,
  };
  for (const order of orders) counts[order.status] += 1;
  return counts;
};

export const computeStats = ({
  orders,
  steps,
  incidents,
}: StatsInput): FactoryStats => {
  const shipped = orders.filter((order) => SHIPPED.includes(order.status));
  const incidentsOf = (orderId: string) =>
    incidents.filter((incident) => incident.orderId === orderId);
  const stepsOf = (orderId: string) =>
    steps.filter((step) => step.orderId === orderId && ranStep(step));

  const firstPass = shipped.filter(
    (order) =>
      incidentsOf(order.id).length === 0 &&
      stepsOf(order.id).every((step) => step.attemptsUsed === 1),
  ).length;
  const autonomous = shipped.filter((order) =>
    incidentsOf(order.id).every(
      (incident) => incident.triageOwner !== 'supervisor',
    ),
  ).length;
  const counts = countByStatus(orders);

  return {
    orders: { ...counts, total: orders.length },
    firstPassYield: rateOf(firstPass, shipped.length),
    autonomousRate: rateOf(autonomous, shipped.length),
    mergeRate: rateOf(counts.merged, counts.merged + counts.closed),
  };
};
