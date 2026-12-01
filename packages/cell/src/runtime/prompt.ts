import { relative } from 'node:path';
import type { WikiPageSummary } from '@repo/line/wiki';
import type { SkillSummary } from '../domain/guidance.ts';
import type { RoleDefinition } from '../domain/role.ts';
import type { Workspace } from './context.ts';

const NONE = '_none_';
const PLAIN_ARG = /^[A-Za-z0-9_./:=-]+$/;
const RULE_BYTE_BUDGET = 16_384;
const LEADING_FRONTMATTER = /^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/;

export type StationInput = { name: string; content: string };

export type RuleFile = { path: string; content: string };

export type Guidance = {
  rules: readonly RuleFile[];
  skills: readonly SkillSummary[];
  wiki?: readonly WikiPageSummary[];
  /** instruction files the repo has, used when the role lists no rules */
  fallback: readonly RuleFile[];
};

export type PromptFooter = {
  guidance: Guidance;
  role: RoleDefinition;
  workspace: Workspace;
  stationDir: string;
  operatorCommand: string;
  inputs: readonly StationInput[];
};

const shellQuote = (value: string): string =>
  PLAIN_ARG.test(value) ? value : `'${value.replaceAll("'", `'\\''`)}'`;

const readSection = (title: string, paths: readonly string[]): string[] =>
  paths.length === 0
    ? []
    : [
        `## ${title}`,
        `Read each file in full before you start, including every file it links as a rule. They are mandatory:\n\n${paths.map((path) => `- \`${path}\``).join('\n')}`,
      ];

const rulesSection = ({
  rules,
  fallback,
}: Pick<Guidance, 'rules' | 'fallback'>): string[] => {
  const files = rules.length > 0 ? rules : fallback;
  if (files.length === 0) return [];
  const bodies = files.map(({ path, content }) => ({
    path,
    body: content.replace(LEADING_FRONTMATTER, '').trim(),
  }));
  const bytes = bodies.reduce(
    (total, { body }) => total + Buffer.byteLength(body),
    0,
  );
  if (bytes > RULE_BYTE_BUDGET) {
    return readSection(
      'Rules',
      files.map(({ path }) => path),
    );
  }
  return [
    '## Rules',
    'Mandatory. Follow every rule below in full. Read any linked file that is not listed here.',
    ...bodies.map(({ path, body }) => `### ${path}\n\n${body}`),
  ];
};

const skillLineOf = ({ path, name, description }: SkillSummary): string => {
  if (name && description) return `- \`${path}\` - ${name}: ${description}`;
  if (description) return `- \`${path}\` - ${description}`;
  return `- \`${path}\``;
};

const skillsSection = (skills: readonly SkillSummary[]): string[] =>
  skills.length === 0
    ? []
    : [
        '## Skills',
        `Read a skill file when it applies to your task:\n\n${skills.map(skillLineOf).join('\n')}`,
      ];

const wikiLineOf = ({
  path,
  title,
  summary,
  paths,
}: WikiPageSummary): string => {
  const scope = paths.length > 0 ? ` [${paths.join(', ')}]` : '';
  if (title && summary) return `- \`${path}\` - ${title}: ${summary}${scope}`;
  if (title) return `- \`${path}\` - ${title}${scope}`;
  if (summary) return `- \`${path}\` - ${summary}${scope}`;
  return `- \`${path}\`${scope}`;
};

const wikiSection = (wiki: readonly WikiPageSummary[]): string[] =>
  wiki.length === 0
    ? []
    : [
        '## Wiki',
        `Repo knowledge wiki. Read relevant pages on demand and follow their context and evidence links:\n\n${wiki.map(wikiLineOf).join('\n')}`,
      ];

export const operatorCommandOf = (selfCommand: readonly string[]): string =>
  [...selfCommand.map(shellQuote), 'operator'].join(' ');

export const orNone = (value: string | null | undefined): string =>
  value === null || value === undefined || value.trim() === '' ? NONE : value;

/** Rules come first so every runner reads them before the role body. */
export const assemblePrompt = (
  guidance: Pick<Guidance, 'rules' | 'fallback'>,
  body: string,
  footer: string,
): string => [...rulesSection(guidance), body, footer].join('\n\n');

/** What the Cell adds to every role: skills index, inputs, where outputs go, and how to report. */
export const promptFooter = (
  footer: PromptFooter,
  verbs: readonly string[],
): string => {
  const dir = relative(footer.workspace.path, footer.stationDir);
  const outputs = Object.values(footer.role.config.outputs).map((spec) => {
    const headings = spec.requiredHeadings?.length
      ? ` with markdown headings ${spec.requiredHeadings.join(', ')}`
      : '';
    const format = spec.format
      ? ' whose first line is `type(scope): title`'
      : '';
    return `- \`${dir}/${spec.file}\`${headings}${format}`;
  });
  const { skills, wiki = [] } = footer.guidance;
  return [
    ...skillsSection(skills),
    ...wikiSection(wiki),
    ...(footer.inputs.length === 0
      ? []
      : [
          '## Station Inputs',
          ...footer.inputs.map(
            (input) => `### ${input.name}\n\n${orNone(input.content)}`,
          ),
        ]),
    '## Output Files',
    `Write these exact paths, relative to this worktree. Never commit them:\n\n${outputs.join('\n')}`,
    '## Reporting',
    `Finish by running exactly one of these. If it is refused, fix what it lists and run it again:\n\n${verbs.map((verb) => `- \`${footer.operatorCommand} ${verb}\``).join('\n')}`,
  ].join('\n\n');
};
