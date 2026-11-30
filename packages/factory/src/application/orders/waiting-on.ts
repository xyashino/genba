import type { WaitingOn } from '@repo/contracts/orders.contract';
import { isParentReady } from '../../domain/schedule.ts';
import type { StoredOrder } from '../ports/store.port.ts';

export const waitingOnOf = (
  order: StoredOrder,
  parentOf: (slug: string) => StoredOrder | undefined,
): WaitingOn => {
  if (order.status !== 'queued' || order.parentSlug === null) return null;
  const parent = parentOf(order.parentSlug);
  if (parent === undefined || isParentReady(parent.status)) return null;
  return { slug: parent.slug, status: parent.status };
};
