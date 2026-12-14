import { importOrdersContract } from '@repo/contracts/orders.contract';
import type { ParsedOrder } from '@repo/line/order';
import type { LoopbackApiPort } from '@repo/cell/ports/loopback-api.port';
import { EXIT } from '../../domain/exit-codes.ts';
import type { CliDeps } from '../context.ts';
import { CliError, onSignalOf } from '../context.ts';
import { ensureDaemon, requireDaemon } from '../daemon-link.ts';
import { table } from '../output.ts';
import { allOrders, orderDetailOf } from '../services/factory-queries.ts';
import { ordersFolderOf, readOrders } from '../services/orders-reader.ts';

const POLL_MS = 500;
const INTERRUPTED_EXIT = 130;
const SETTLED = ['delivered', 'merged', 'blocked', 'closed', 'cancelled'];

const waitTextOf = ({ slug, status }: { slug: string; status: string }) =>
  `waiting on ${slug} (${status})`;

const submit = async (api: LoopbackApiPort, orders: ParsedOrder[]) =>
  importOrdersContract.out[200].parse(
    await api.request('POST', '/orders/import', {
      orders: orders.filter((order) => order.status === 'queued'),
    }),
  );

export const runImport = async (
  deps: CliDeps,
  paths: readonly string[],
): Promise<number> => {
  const orders = await readOrders(
    deps,
    paths.length === 0 ? [await ordersFolderOf(deps)] : paths,
  );
  const { api } = await ensureDaemon(deps);
  const { imported, skipped } = await submit(api, orders);
  const notQueued = orders.filter((order) => order.status !== 'queued').length;
  deps.out(
    `imported ${imported}, already known ${skipped}, not queued ${notQueued}`,
  );
  return EXIT.ok;
};

export const runQueue = async (
  deps: CliDeps,
  { json }: { json: boolean },
): Promise<number> => {
  const { api, health } = await requireDaemon(deps);
  const orders = await allOrders(api);
  if (json) {
    deps.out(JSON.stringify({ cells: health.cells, orders }, null, 2));
    return EXIT.ok;
  }
  deps.out(
    `cells ${health.cells.length}/${health.desired}${health.crashLoop ? ' (crash loop: see .genba-local/logs)' : ''}`,
  );
  deps.out(
    orders.length === 0
      ? 'no orders'
      : table(
          ['ORDER', 'STATUS', 'PRIORITY', 'LINE', 'PR'],
          orders.map((order) => [
            order.slug,
            order.waitingOn === null
              ? order.status
              : `${order.status}, ${waitTextOf(order.waitingOn)}`,
            order.priority,
            order.line,
            order.prUrl ?? '',
          ]),
        ),
  );
  return EXIT.ok;
};

export const runOrder = async (
  deps: CliDeps,
  slug: string,
  { json }: { json: boolean },
): Promise<number> => {
  const { api } = await requireDaemon(deps);
  const detail = await orderDetailOf(api, slug);
  if (json) {
    deps.out(JSON.stringify(detail, null, 2));
    return EXIT.ok;
  }
  const { order, waitingOn, steps, jobs } = detail;
  deps.out(
    [
      `${order.slug}: ${order.status} (${order.line}, ${order.priority})`,
      ...(waitingOn === null ? [] : [waitTextOf(waitingOn)]),
      ...(order.prUrl === null ? [] : [`PR ${order.prUrl}`]),
      table(
        ['STATION', 'STATUS', 'ATTEMPTS'],
        steps.map((step) => [
          step.stationId,
          step.status,
          `${step.attemptsUsed}/${step.maxAttempts}`,
        ]),
      ),
      ...jobs
        .filter((job) => job.status === 'failed')
        .map(
          (job) => `\n${job.stationId} #${job.attempt}: ${job.summary ?? ''}`,
        ),
    ].join('\n'),
  );
  return EXIT.ok;
};

export const runCancel = async (
  deps: CliDeps,
  slug: string,
): Promise<number> => {
  const { api } = await requireDaemon(deps);
  await api.request('POST', `/orders/${encodeURIComponent(slug)}/cancel`);
  deps.out(`cancelled ${slug}`);
  return EXIT.ok;
};

/** Imports one order, makes sure a Cell is up, and follows the order until it settles. */
export const runRun = async (deps: CliDeps, path: string): Promise<number> => {
  const orders = await readOrders(deps, [path]);
  const [order] = orders;
  if (orders.length !== 1 || order === undefined) {
    throw new CliError('`genba run` takes one order file');
  }
  const { api, health } = await ensureDaemon(deps);
  await submit(api, orders);
  if (health.desired === 0) {
    await api.request('POST', '/cells/scale', { count: 1 });
  }
  const printed = new Set<string>();
  const stop = new AbortController();
  const off = onSignalOf(deps, 'SIGINT', () => stop.abort());
  try {
    while (!stop.signal.aborted) {
      const detail = await orderDetailOf(api, order.slug);
      for (const job of detail.jobs) {
        if (job.finishedAt !== null && !printed.has(job.id)) {
          printed.add(job.id);
          deps.out(`${job.stationId} #${job.attempt}: ${job.status}`);
        }
      }
      if (SETTLED.includes(detail.order.status)) {
        deps.out(
          `${order.slug}: ${detail.order.status}${detail.order.prUrl === null ? '' : ` ${detail.order.prUrl}`}`,
        );
        return ['delivered', 'merged'].includes(detail.order.status)
          ? EXIT.ok
          : EXIT.refused;
      }
      await new Promise((done) => setTimeout(done, POLL_MS));
    }
    return INTERRUPTED_EXIT;
  } finally {
    off();
  }
};
