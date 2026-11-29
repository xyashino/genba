import type { IncidentReason } from '@repo/contracts/enums';
import { insertable } from './description.ts';
import type { Section } from './description.ts';

const REASON_TEXT: Record<IncidentReason, string> = {
  step_retries_exhausted: 'the station failed on every allowed attempt',
  operator_blocked: 'the agent reported that it is blocked',
  env_error: 'the environment could not run the station',
  quota_exhausted: 'the agent quota is used up',
  stale_base: 'the base branch is out of date',
};

const FALLBACK_TYPE = 'chore(genba)';
export const WIP_TITLE = /^chore\(genba\): WIP /;
const NONE = '_none_';
const NO_CHECKS = 'No checks ran: nothing was verified automatically.';
const SHORT_SHA = 7;
const WHITESPACE_RUN = /(\s+)/;
const CELL_PATH = /\.cell\/[^\s`]*/g;
const OBJECTIVE_HEADING = /^##\s+Objective\s*$/im;
const NEXT_HEADING = /^#{1,2}\s/m;
const FRONTMATTER_KEYS = 40;

export type CheckRun = { command: string; commit: string };

export type AuditRun = { commit: string; output: string | null };

export type DecisionEntry = {
  path: string;
  summary: string | null;
  why: string | null;
};

export type StationRow = {
  stationId: string;
  status: string;
  attemptsUsed: number;
};

export type DeliveryFacts = {
  title: string;
  objective: string;
  /** commit message body: the list of behaviour changes */
  changes: string;
  decisions: DecisionEntry[];
  report: string;
  checks: CheckRun[];
  /** null when the Line has no audit station */
  audit: AuditRun | null;
  stations: StationRow[];
};

export type EscalationFacts = {
  slug: string;
  title: string;
  objective: string;
  reason: IncidentReason | null;
  stationId: string | null;
  summary: string;
  diagnosis: string | null;
  draftPrUrl: string | null;
};

const bulletsOf = (items: readonly string[]): string =>
  items.length === 0 ? NONE : items.map((item) => `- ${item}`).join('\n');

const shortShaOf = (sha: string): string => sha.slice(0, SHORT_SHA);

const sectionAfter = (objective: string, heading: RegExp): string | null => {
  const start = heading.exec(objective);
  if (start === null) return null;
  const rest = objective.slice(start.index + start[0].length);
  const next = NEXT_HEADING.exec(rest);
  return (next === null ? rest : rest.slice(0, next.index)).trim() || null;
};

const firstParagraphOf = (objective: string): string | null =>
  objective
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.trim())
    .find((paragraph) => paragraph !== '' && !paragraph.startsWith('#')) ??
  null;

const frontmatterValue = (text: string, key: string): string | null => {
  const head = text.split('\n').slice(0, FRONTMATTER_KEYS).join('\n');
  const match = new RegExp(`^${key}:\\s*(.+?)\\s*$`, 'm').exec(head);
  return match === null ? null : (match[1] ?? '').replace(/^"(.*)"$/, '$1');
};

const verificationOf = (facts: DeliveryFacts): string => {
  const lines = facts.checks.map(
    ({ command, commit }) =>
      `\`${command.replaceAll('`', "'")}\` passed at \`${shortShaOf(commit)}\``,
  );
  const checks =
    lines.length === 0
      ? NO_CHECKS
      : `These checks passed:\n\n${bulletsOf(lines)}`;
  if (facts.audit === null) return checks;
  const verdict = `Audit verdict: pass at \`${shortShaOf(facts.audit.commit)}\``;
  return `${checks}\n\n${verdict}`;
};

const stationsTable = (stations: readonly StationRow[]): string =>
  [
    '| Station | Status | Attempts |',
    '| :--- | :--- | :--- |',
    ...stations.map(
      (step) => `| ${step.stationId} | ${step.status} | ${step.attemptsUsed} |`,
    ),
  ].join('\n');

const decisionsOf = (entries: readonly DecisionEntry[]): string =>
  entries
    .map(
      (entry) =>
        `- \`${entry.path}\`\n  - ${entry.summary ?? NONE}\n  - why: ${entry.why ?? NONE}`,
    )
    .join('\n');

const present = (section: Section | null): Section[] =>
  section === null ? [] : [section];

// Token by token: a regex over the whole text backtracks quadratically on long words.
export const stripCellPaths = (text: string): string =>
  text
    .split(WHITESPACE_RUN)
    .map((part) =>
      part.includes('.cell/')
        ? part.replace(CELL_PATH, 'genba run file')
        : part,
    )
    .join('');

export const summaryOf = (objective: string, title: string): string =>
  sectionAfter(objective, OBJECTIVE_HEADING) ??
  firstParagraphOf(objective) ??
  title;

export const prTitleOf = (commitText: string, orderTitle: string): string => {
  const subject = commitText.trim().split('\n')[0]?.trim() ?? '';
  return subject === '' ? `${FALLBACK_TYPE}: ${orderTitle}` : subject;
};

export const decisionOf = (path: string, text: string): DecisionEntry => ({
  path,
  summary: frontmatterValue(text, 'summary'),
  why: frontmatterValue(text, 'why'),
});

export const deliverySections = (facts: DeliveryFacts): Section[] => {
  const changes = facts.changes.trim();
  const report = stripCellPaths(facts.report.trim());
  const auditOutput = facts.audit?.output?.trim() ?? '';
  return [
    {
      heading: 'Summary',
      text: insertable(summaryOf(facts.objective, facts.title)),
      shrink: 7,
    },
    ...present(
      changes === ''
        ? null
        : { heading: 'Changes', text: insertable(changes), shrink: 5 },
    ),
    ...present(
      facts.decisions.length === 0
        ? null
        : {
            heading: 'Decision',
            text: insertable(decisionsOf(facts.decisions)),
            shrink: 6,
          },
    ),
    { heading: 'Verification', text: verificationOf(facts) },
    ...present(
      auditOutput === ''
        ? null
        : {
            heading: '',
            details: 'Audit output',
            text: insertable(auditOutput),
            shrink: 3,
          },
    ),
    {
      heading: '',
      details: 'Work order',
      text: insertable(`# ${facts.title}\n\n${facts.objective}`),
      shrink: 1,
    },
    ...present(
      report === ''
        ? null
        : {
            heading: '',
            details: 'Builder report',
            text: insertable(report),
            shrink: 2,
          },
    ),
    ...present(
      facts.stations.length === 0
        ? null
        : {
            heading: '',
            details: 'Stations',
            text: stationsTable(facts.stations),
            shrink: 4,
          },
    ),
  ];
};

export const escalationSections = (facts: EscalationFacts): Section[] => {
  const diagnosis = facts.diagnosis?.trim();
  const reason =
    facts.reason === null
      ? 'unknown'
      : `${REASON_TEXT[facts.reason]} (\`${facts.reason}\`)`;
  return [
    {
      heading: `genba stopped on order \`${facts.slug}\``,
      text: `- Reason: ${reason}\n- Station: \`${facts.stationId ?? 'unknown'}\``,
    },
    {
      heading: 'Work Order',
      text: insertable(facts.objective.trim() || facts.title),
      shrink: 2,
    },
    {
      heading: 'Failure',
      text: insertable(facts.summary.trim() || NONE),
      shrink: 7,
    },
    ...present(
      diagnosis
        ? { heading: 'Diagnosis', text: insertable(diagnosis), shrink: 1 }
        : null,
    ),
    ...present(
      facts.draftPrUrl === null
        ? null
        : { heading: '', text: `Draft PR: ${facts.draftPrUrl}` },
    ),
  ];
};
