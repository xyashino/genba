import { ORDER_TYPES } from '@repo/contracts/enums';
import type { OrderType } from '@repo/contracts/enums';

const REMOTE_PREFIX = 'origin/';
const DEFAULT_ORDER_PREFIX = 'genba';
export const ORDER_BRANCH_PREFIXES = [
  DEFAULT_ORDER_PREFIX,
  ...ORDER_TYPES,
] as const;
const ORDER_TYPE_SET: ReadonlySet<string> = new Set(ORDER_TYPES);

export type OrderBranch = {
  slug: string;
  branch: string;
  type: OrderType | null;
};

export const orderBranchOf = (slug: string, type?: OrderType | null): string =>
  `${type ?? DEFAULT_ORDER_PREFIX}/${slug}`;

export const parseOrderBranch = (branch: string): OrderBranch | null => {
  const slash = branch.indexOf('/');
  if (slash <= 0 || slash === branch.length - 1) return null;
  const prefix = branch.slice(0, slash);
  const slug = branch.slice(slash + 1);
  if (prefix === DEFAULT_ORDER_PREFIX) return { slug, branch, type: null };
  if (ORDER_TYPE_SET.has(prefix)) {
    return { slug, branch, type: prefix as OrderType };
  }
  return null;
};

/** The origin ref wins: a fetch updates it, never the local branch. */
export const baseRefOf = (baseBranch: string, hasRemoteRef: boolean): string =>
  hasRemoteRef ? `${REMOTE_PREFIX}${baseBranch}` : baseBranch;
