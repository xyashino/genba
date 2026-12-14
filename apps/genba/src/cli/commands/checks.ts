import { summarizeChecks } from '@repo/cell/domain/ci';
import type { CiState } from '@repo/cell/domain/ci';
import type { ForgePort } from '@repo/cell/probes';
import { EXIT } from '../../domain/exit-codes.ts';
import type { CliDeps } from '../context.ts';
import { manifestOf, repoRootOf } from '../context.ts';
import { requireDaemon } from '../daemon-link.ts';
import { table } from '../output.ts';
import { mapLimit } from '../services/concurrency.ts';
import { allOrders } from '../services/factory-queries.ts';
import type { OrderSummary } from '../services/factory-queries.ts';

const CHECKS_CONCURRENCY = 4;

type DeliveredPr = { slug: string; prNumber: number; prUrl: string };

export type CheckRow = {
  slug: string;
  prUrl: string;
  state: CiState | 'unknown';
  failed: string[];
  error: string | null;
};

const deliveredPrOf = (order: OrderSummary): DeliveredPr[] =>
  order.status === 'delivered' &&
  order.prNumber !== null &&
  order.prUrl !== null
    ? [{ slug: order.slug, prNumber: order.prNumber, prUrl: order.prUrl }]
    : [];

const rowOf = async (
  forge: ForgePort,
  root: string,
  pr: DeliveredPr,
): Promise<CheckRow> => {
  try {
    const summary = summarizeChecks(await forge.getPrChecks(root, pr.prNumber));
    return { slug: pr.slug, prUrl: pr.prUrl, ...summary, error: null };
  } catch (error) {
    return {
      slug: pr.slug,
      prUrl: pr.prUrl,
      state: 'unknown',
      failed: [],
      error: error instanceof Error ? error.message : String(error),
    };
  }
};

const detailOf = ({ failed, error }: CheckRow): string =>
  error ?? failed.join(', ');

const isProblem = ({ state }: CheckRow): boolean =>
  state === 'failing' || state === 'unknown';

const textOf = (rows: readonly CheckRow[]): string =>
  rows.length === 0
    ? 'no delivered PRs'
    : table(
        ['ORDER', 'PR', 'CI', 'DETAIL'],
        rows.map((row) => [row.slug, row.prUrl, row.state, detailOf(row)]),
      );

export const runChecks = async (
  deps: CliDeps,
  { json }: { json: boolean },
): Promise<number> => {
  const { api } = await requireDaemon(deps);
  const root = await repoRootOf(deps);
  const forge = deps.forgeOf(await manifestOf(deps, root));
  const prs = (await allOrders(api)).flatMap(deliveredPrOf);
  const rows = await mapLimit(prs, CHECKS_CONCURRENCY, (pr) =>
    rowOf(forge, root, pr),
  );
  deps.out(json ? JSON.stringify(rows, null, 2) : textOf(rows));
  return rows.some(isProblem) ? EXIT.refused : EXIT.ok;
};
