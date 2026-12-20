import { ForgeError } from '@repo/forge/types';
import type { IssueLabel, PrInfo, PrMergeable } from '@repo/forge/types';
import type { PrOutcome } from '@repo/contracts/enums';
import type { Body, Section } from '../domain/description.ts';
import type { PrCheck } from '../domain/ci.ts';

export type PublishPrSpec = {
  cwd: string;
  branch: string;
  baseBranch: string;
  title: string;
  /** genba's text only; the adapter keeps whatever a person wrote around it */
  body: Body;
  draft: boolean;
  /** keep the existing PR title untouched when updating an open PR */
  preserveTitle?: boolean;
  /** created when missing and attached; label failures record warnings instead of failing delivery */
  labels?: IssueLabel[];
  /** removed from an open PR when present; label failures record warnings instead of failing delivery */
  removeLabels?: string[];
};

export type AndonIssueSpec = {
  cwd: string;
  orderSlug: string;
  title: string;
  body: readonly Section[];
};

export type ForgeRef = {
  url: string;
  number: number;
};

export type ForgeResult = ForgeRef & {
  /** shown to whoever runs genba; a failed andon issue update keeps its ref */
  warnings: string[];
};

export type ForgePort = {
  publishPr(spec: PublishPrSpec): Promise<ForgeResult>;
  upsertAndonIssue(spec: AndonIssueSpec): Promise<ForgeResult>;
  getPrStatus(cwd: string, prNumber: number): Promise<PrOutcome>;
  getPrInfo(cwd: string, prNumber: number): Promise<PrInfo>;
  getPrChecks(cwd: string, prNumber: number): Promise<PrCheck[]>;
  checkAuth(cwd: string): Promise<boolean>;
};

export { ForgeError };
export type { PrInfo, PrMergeable };
