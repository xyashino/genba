import type { OrderStatus } from '@repo/contracts/enums';
import type { WaitingOn } from '@repo/contracts/orders.contract';
import { isParentReady } from './schedule.ts';

export type OrderGate = {
  slug: string;
  status: OrderStatus;
  parentSlug: string | null;
};

export const waitingOnOf = (
  order: OrderGate,
  parentOf: (slug: string) => OrderGate | undefined,
): WaitingOn => {
  if (order.status !== 'queued' || order.parentSlug === null) return null;
  const parent = parentOf(order.parentSlug);
  if (parent === undefined || isParentReady(parent.status)) return null;
  return { slug: parent.slug, status: parent.status };
};
