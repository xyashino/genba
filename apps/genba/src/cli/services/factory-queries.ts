import { getOrderContract, jobSchema } from '@repo/contracts/jobs.contract';
import { listOrdersContract } from '@repo/contracts/orders.contract';
import type { LoopbackApiPort } from '@repo/cell/ports/loopback-api.port';
import { z } from 'zod';

const PAGE_SIZE = 100;

const orderDetailSchema = getOrderContract.out[200].extend({
  jobs: z.array(jobSchema.extend({ summary: z.string().nullable() })),
});

export type OrderSummary = z.infer<
  (typeof listOrdersContract.out)[200]
>['items'][number];

export type OrderDetail = z.infer<typeof orderDetailSchema>;

export const orderDetailOf = async (
  api: LoopbackApiPort,
  key: string,
): Promise<OrderDetail> =>
  orderDetailSchema.parse(
    await api.request('GET', `/orders/${encodeURIComponent(key)}`),
  );

export const allOrders = async (
  api: LoopbackApiPort,
): Promise<OrderSummary[]> => {
  const items: OrderSummary[] = [];
  let cursor: string | null = '0';
  while (cursor !== null) {
    const page = listOrdersContract.out[200].parse(
      await api.request('GET', `/orders?limit=${PAGE_SIZE}&cursor=${cursor}`),
    );
    items.push(...page.items);
    cursor = page.nextCursor;
  }
  return items;
};
