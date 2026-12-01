import { relative } from 'node:path';
import {
  DECISIONS_DIR,
  NOTES_DIR,
  SESSIONS_DIR,
  toPosixPath,
} from '@repo/line/runtime-paths';
import type { MemoryPage } from '@repo/line/memory';
import type { SkillSummary } from '../domain/guidance.ts';
import type { RoleDefinition } from '../domain/role.ts';
import type { Workspace } from './context.ts';

const NONE = '_none_';
const PLAIN_ARG = /^[A-Za-z0-9_./:=-]+$/;
const WIN_PLAIN_ARG = /^[A-Za-z0-9_./:\\=-]+$/;

export type StationInput = { name: string; content: string };

export type MemoryGuidance = {
  dir: string;
  pages: readonly MemoryPage[];
};

export type Guidance = {
  rules: readonly string[];
  skills: readonly SkillSummary[];
  memory?: MemoryGuidance;
  /** instruction files the repo has, used when the role lists no rules */
  fallback: readonly string[];
};

export type PromptFooter = {
  guidance: Guidance;
  role: RoleDefinition;
  workspace: Workspace;
  stationDir: string;
  operatorCommand: string;
  inputs: readonly StationInput[];
};

const winQuote = (value: string): string => {
  const escaped = value.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1');
  return `"${escaped}"`;
};

const shellQuote = (
  value: string,
  platform: NodeJS.Platform = process.platform,
): string => {
  if (platform === 'win32') {
    return WIN_PLAIN_ARG.test(value) ? value : winQuote(value);
  }
  return PLAIN_ARG.test(value) ? value : `'${value.replaceAll("'", `'\\''`)}'`;
};

const readSection = (title: string, paths: readonly string[]): string[] =>
  paths.length === 0
    ? []
    : [
        `## ${title}`,
        `Read each file in full before you start, including every file it links as a rule. They are mandatory:\n\n${paths.map((path) => `- \`${path}\``).join('\n')}`,
      ];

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

const memoryLineOf = ({ path, title, summary, paths }: MemoryPage): string => {
  const scope = paths.length > 0 ? ` [${paths.join(', ')}]` : '';
  if (title && summary) return `- \`${path}\` - ${title}: ${summary}${scope}`;
  if (title) return `- \`${path}\` - ${title}${scope}`;
  if (summary) return `- \`${path}\` - ${summary}${scope}`;
  return `- \`${path}\`${scope}`;
};

const memorySection = (memory: MemoryGuidance | undefined): string[] =>
  memory === undefined || memory.pages.length === 0
    ? []
    : [
        '## Memory',
        `Repo memory in \`${memory.dir}/\`. Read relevant knowledge pages on demand and follow their links. Search \`${memory.dir}/${NOTES_DIR}/\` for single facts and \`${memory.dir}/${DECISIONS_DIR}/\` for why a choice was made. Open \`${memory.dir}/${SESSIONS_DIR}/\` and cited sources to verify a claim.\n\n${memory.pages.map(memoryLineOf).join('\n')}`,
      ];

export const operatorCommandOf = (
  selfCommand: readonly string[],
  platform: NodeJS.Platform = process.platform,
): string =>
  [...selfCommand.map((part) => shellQuote(part, platform)), 'operator'].join(
    ' ',
  );

export const orNone = (value: string | null | undefined): string =>
  value === null || value === undefined || value.trim() === '' ? NONE : value;

/** What the Cell adds to every role: rules, skills index, inputs, where outputs go, and how to report. */
export const promptFooter = (
  footer: PromptFooter,
  verbs: readonly string[],
): string => {
  const dir = toPosixPath(relative(footer.workspace.path, footer.stationDir));
  const outputs = Object.values(footer.role.config.outputs).map((spec) => {
    const headings = spec.requiredHeadings?.length
      ? ` with markdown headings ${spec.requiredHeadings.join(', ')}`
      : '';
    const format = spec.format
      ? ' whose first line is `type(scope): title`'
      : '';
    return `- \`${dir}/${spec.file}\`${headings}${format}`;
  });
  const { rules, skills, memory, fallback } = footer.guidance;
  return [
    ...readSection('Rules', rules.length > 0 ? rules : fallback),
    ...skillsSection(skills),
    ...memorySection(memory),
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
