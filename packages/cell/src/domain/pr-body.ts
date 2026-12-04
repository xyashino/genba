import { INCIDENT_RESOLUTIONS } from '@repo/contracts/enums';
import type { IncidentReason } from '@repo/contracts/enums';
import type { JobSession, JobTokenUsage } from '@repo/contracts/jobs.contract';
import { bodyOf, insertable } from './description.ts';
import type { Body, Section } from './description.ts';
import { DEFAULT_PR_TEMPLATE, templateLayout } from './pr-template.ts';
import type { Field } from './pr-template.ts';

const REASON_TEXT: Record<IncidentReason, string> = {
  step_retries_exhausted: 'the station failed on every allowed attempt',
  operator_blocked: 'the agent reported that it is blocked',
  env_error: 'the environment could not run the station',
  quota_exhausted: 'the agent quota is used up',
  stale_base: 'the base branch is out of date',
  budget_exceeded: 'the order reached its cost cap',
};

const FALLBACK_TYPE = 'chore(genba)';
export const WIP_TITLE = /^chore\(genba\): WIP /;
const NONE = '_none_';
const NO_CHECKS = 'No checks ran: nothing was verified automatically.';
const SHORT_SHA = 7;
const WHITESPACE_RUN = /(\s+)/;
// eslint-disable-next-line no-control-regex
const ANSI_ESCAPE = /\u001b\[[0-?]*[ -/]*[@-~]/g;
const CELL_PATH = /\.cell\/[^\s`]*/g;
const OBJECTIVE_HEADING = /^##\s+Objective\s*$/im;
const NEXT_HEADING = /^#{1,2}\s/m;
const FRONTMATTER_KEYS = 40;
// Split with a capture group: odd parts are URLs, which a handoff keeps.
const URL_PART = /(https?:\/\/[^\s`'"<>()[\]]+)/;
const FILE_URL = /file:\/\/[^\s`'"<>()[\]]*/g;
// Only system roots count: routes, slash commands and closing tags look the same otherwise. A short flag letter before a slash is a flag (`-L/opt/...`), not a relative path; after `<repo>` the slash is repo-relative. Home and root folders share the start, so `pages/home` and `/api/root` stay.
const PATH_START = /(?:(?<=-[A-Za-z])|(?<![\w.~/]|<repo>))/.source;
const HOME_PATH = new RegExp(
  `${PATH_START}\\/(?:home|Users)\\/[^\\s/\`'"]+`,
  'g',
);
const ROOT_PATH = new RegExp(`${PATH_START}\\/root(?=[\\s/\`'"]|$)`, 'gm');
const LOCAL_PATH = new RegExp(
  `${PATH_START}\\/(?:home|Users|root|tmp|var|opt|srv|usr|etc|mnt|media|private|Volumes|nix)(?![\\w.@+%-])(?:\\/[\\w.@+%-]+)*`,
  'g',
);
// A user name is never a path segment or a version tag such as `actions/checkout@v4` or `bun@1.3.0`, but it follows `//` in `ssh://` and `git+ssh://` URLs; a host is a name or an IPv4 address.
const USER_HOST =
  /(?:(?<![\w./@-])|(?<=\/\/))[\w.+-]+@(?:\d{1,3}(?:\.\d{1,3}){3}(?!\d)|[A-Za-z][\w-]*(?:\.[\w-]+)*)/g;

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

export type AgentRunRow = {
  stationId: string;
  attempt: number;
  status: string;
  runner: string | null;
  model: string | null;
  durationMs: number | null;
  session: JobSession | null;
  costUsd: number | null;
  usage: JobTokenUsage | null;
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
  agentRuns?: AgentRunRow[];
};

export type CompletedStation = {
  stationId: string;
  /** subject of the station's checkpoint commit; null when it has none */
  subject: string | null;
  changes: string;
};

export type EscalationFacts = {
  slug: string;
  title: string;
  objective: string;
  reason: IncidentReason | null;
  stationId: string | null;
  summary: string;
  diagnosis: string | null;
  incidentId: string | null;
  /** false for `run --once`: its queue, and so its incident resolution, is gone */
  resumable: boolean;
  completed: readonly CompletedStation[];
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

const formatTokens = (count: number): string =>
  count >= 1000 ? `${(count / 1000).toFixed(1)}k` : String(count);

const formatDuration = (ms: number): string => {
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return rest === 0 ? `${minutes}m` : `${minutes}m ${rest}s`;
};

const formatCost = (usd: number): string =>
  usd < 0.01 && usd > 0 ? `$${usd.toFixed(4)}` : `$${usd.toFixed(2)}`;

const usageLineOf = (
  usage: JobTokenUsage | null,
  durationMs: number | null,
): string | null => {
  const parts: string[] = [];
  if (usage !== null) {
    parts.push(`\`${formatTokens(usage.inputTokens)}\` in`);
    parts.push(`\`${formatTokens(usage.outputTokens)}\` out`);
    if (usage.cacheReadTokens > 0) {
      parts.push(`\`${formatTokens(usage.cacheReadTokens)}\` cache read`);
    }
    if (usage.cacheWriteTokens > 0) {
      parts.push(`\`${formatTokens(usage.cacheWriteTokens)}\` cache write`);
    }
  }
  const duration =
    durationMs === null ? null : `(${formatDuration(durationMs)})`;
  if (parts.length === 0 && duration === null) return null;
  if (parts.length === 0) return duration;
  return duration === null
    ? parts.join(', ')
    : `${parts.join(', ')} ${duration}`;
};

const agentRunsSection = (runs: readonly AgentRunRow[]): string =>
  runs
    .map((run, index) => {
      const agentLabel =
        run.runner === null
          ? NONE
          : run.model === null
            ? `\`${run.runner}\``
            : `\`${run.runner}\` / \`${run.model}\``;
      const lines = [
        `### Step ${index + 1} - \`${run.stationId}\` (attempt ${run.attempt}, ${run.status})`,
        `- **Agent:** ${agentLabel}`,
      ];
      if (run.session !== null) {
        lines.push('- **Session:**');
        lines.push(`  - **ID:** \`${run.session.id}\``);
        if (run.session.url !== undefined) {
          lines.push(`  - **URL:** ${run.session.url}`);
        }
        if (run.session.command !== undefined) {
          lines.push(`  - **Command:** \`${run.session.command}\``);
        }
      }
      if (run.costUsd !== null) {
        lines.push(`- **Cost:** \`${formatCost(run.costUsd)}\``);
      }
      const usageLine = usageLineOf(run.usage, run.durationMs);
      if (usageLine !== null) {
        lines.push(`- **Usage:** ${usageLine}`);
      }
      return lines.join('\n');
    })
    .join('\n\n');

const decisionsOf = (entries: readonly DecisionEntry[]): string =>
  entries
    .map(
      (entry) =>
        `- \`${entry.path}\`\n  - ${entry.summary ?? NONE}\n  - why: ${entry.why ?? NONE}`,
    )
    .join('\n');

const completedText = (completed: readonly CompletedStation[]): string =>
  completed
    .map(({ stationId, subject, changes }) => {
      const head =
        subject === null
          ? `- \`${stationId}\``
          : `- \`${stationId}\`: ${subject}`;
      return changes === ''
        ? head
        : [head, ...changes.split('\n').map((line) => `  ${line}`)].join('\n');
    })
    .join('\n');

const resumeText = (incidentId: string, stationId: string | null): string => {
  const step = stationId === null ? '' : ` --step ${stationId}`;
  return [
    '- Run on: the genba host of this repo',
    `- Command: \`genba incident resolve ${incidentId} <resolution>${step}\``,
    `- Resolutions: ${INCIDENT_RESOLUTIONS.map((resolution) => `\`${resolution}\``).join(', ')}`,
  ].join('\n');
};

const present = (section: Section | null): Section[] =>
  section === null ? [] : [section];

const scrubPlain = (text: string, repoRoot: string): string =>
  stripCellPaths(
    (repoRoot === '' ? text : text.split(repoRoot).join('<repo>'))
      .replace(FILE_URL, '[local path]')
      .replace(HOME_PATH, '~')
      .replace(ROOT_PATH, '~')
      .replace(LOCAL_PATH, '[local path]')
      .replace(USER_HOST, '[user@host]'),
  );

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

/** Replaces the repo root, home folders and other absolute local paths, and `user@host`, so a handoff names neither. URLs are kept as written. Colour codes go first: their escape bytes would hide a path from the scrub. */
export const scrubLocalPaths = (text: string, repoRoot: string): string =>
  text
    .replace(ANSI_ESCAPE, '')
    .split(URL_PART)
    .map((part, index) => (index % 2 === 1 ? part : scrubPlain(part, repoRoot)))
    .join('');

export const deliverySections = (
  facts: DeliveryFacts,
  template: string = DEFAULT_PR_TEMPLATE,
): Body => {
  const fields: Field[] = [
    {
      name: 'summary',
      text: insertable(summaryOf(facts.objective, facts.title)),
      shrink: 7,
    },
    {
      name: 'changes',
      text: insertable(facts.changes.trim()),
      shrink: 5,
    },
    {
      name: 'decision',
      text: insertable(decisionsOf(facts.decisions)),
      shrink: 6,
    },
    { name: 'verification', text: verificationOf(facts) },
    {
      name: 'audit_output',
      text: insertable(facts.audit?.output?.trim() ?? ''),
      shrink: 3,
    },
    {
      name: 'work_order',
      text: insertable(`# ${facts.title}\n\n${facts.objective}`),
      shrink: 1,
    },
    {
      name: 'builder_report',
      text: insertable(stripCellPaths(facts.report.trim())),
      shrink: 2,
    },
    {
      name: 'stations',
      text: facts.stations.length === 0 ? '' : stationsTable(facts.stations),
      shrink: 4,
    },
    {
      name: 'agent_runs',
      text:
        (facts.agentRuns?.length ?? 0) === 0
          ? ''
          : agentRunsSection(facts.agentRuns ?? []),
      shrink: 2,
    },
  ];
  return bodyOf(fields, templateLayout(template));
};

export const escalationSections = (facts: EscalationFacts): Section[] => {
  const diagnosis = facts.diagnosis?.trim();
  const reason =
    facts.reason === null
      ? 'unknown'
      : `${REASON_TEXT[facts.reason]} (\`${facts.reason}\`)`;
  const completed = completedText(facts.completed);
  return [
    {
      heading: `genba stopped on order \`${facts.slug}\``,
      text: [
        `- Reason: ${reason}`,
        `- Station: \`${facts.stationId ?? 'unknown'}\``,
        ...(facts.incidentId === null
          ? []
          : [`- Incident: \`${facts.incidentId}\``]),
      ].join('\n'),
    },
    {
      heading: 'Work Order',
      text: insertable(facts.objective.trim() || facts.title),
      shrink: 2,
    },
    ...present(
      completed === ''
        ? null
        : {
            heading: 'Completed',
            text: insertable(completed),
            shrink: 1,
          },
    ),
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
      facts.resumable && facts.incidentId !== null
        ? {
            heading: 'Resume',
            text: resumeText(facts.incidentId, facts.stationId),
          }
        : null,
    ),
    ...present(
      facts.draftPrUrl === null
        ? null
        : { heading: '', text: `Draft PR: ${facts.draftPrUrl}` },
    ),
  ];
};
