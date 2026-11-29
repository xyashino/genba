import type { IncidentReason } from '@repo/contracts/enums';

const FALLBACK_TYPE = 'chore(genba)';
const NONE = '_none_';
const REASON_TEXT: Record<IncidentReason, string> = {
  step_retries_exhausted: 'the station failed on every allowed attempt',
  operator_blocked: 'the agent reported that it is blocked',
  env_error: 'the environment could not run the station',
  quota_exhausted: 'the agent quota is used up',
  stale_base: 'the base branch is out of date',
};

export type PrProof = {
  slug: string;
  title: string;
  objective: string;
  report: string;
  checks: readonly string[];
  steps: readonly { stationId: string; status: string; attemptsUsed: number }[];
};

export type EscalationFacts = {
  slug: string;
  title: string;
  objective: string;
  reason: IncidentReason | null;
  stationId: string | null;
  summary: string;
  diagnosis: string | null;
};

const bulletsOf = (items: readonly string[]): string =>
  items.length === 0 ? NONE : items.map((item) => `- ${item}`).join('\n');

export const prTitleOf = (commitText: string, orderTitle: string): string => {
  const subject = commitText.trim().split('\n')[0]?.trim() ?? '';
  return subject === '' ? `${FALLBACK_TYPE}: ${orderTitle}` : subject;
};

export const renderPrBody = (proof: PrProof): string =>
  [
    `## Order \`${proof.slug}\``,
    proof.objective.trim() || proof.title,
    '## Report',
    proof.report.trim() || NONE,
    '## Verification',
    proof.checks.length === 0
      ? 'No verify checks are configured: nothing was verified automatically.'
      : `These checks passed:\n\n${bulletsOf(proof.checks.map((check) => `\`${check}\``))}`,
    '## Stations',
    [
      '| Station | Status | Attempts |',
      '| :--- | :--- | :--- |',
      ...proof.steps.map(
        (step) =>
          `| ${step.stationId} | ${step.status} | ${step.attemptsUsed} |`,
      ),
    ].join('\n'),
  ].join('\n\n');

export const renderEscalationBody = (facts: EscalationFacts): string => {
  const diagnosis = facts.diagnosis?.trim();
  return [
    `## genba stopped on order \`${facts.slug}\``,
    `- Reason: ${facts.reason === null ? 'unknown' : `${REASON_TEXT[facts.reason]} (\`${facts.reason}\`)`}\n- Station: \`${facts.stationId ?? 'unknown'}\``,
    '## Work Order',
    facts.objective.trim() || facts.title,
    '## Failure',
    facts.summary.trim() || NONE,
    ...(diagnosis ? ['## Diagnosis', diagnosis] : []),
  ].join('\n\n');
};
