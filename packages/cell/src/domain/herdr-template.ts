import type { InteractiveLaunchSpec } from '@repo/runners/runner.port';
import { renderRole, type RoleDefinition } from './role.ts';

const HEADER_FENCE = '---';
const MAX_TEMPLATE_NAME_LENGTH = 64;
const DEFAULT_INPUT_VALUE = 'See the task appended below.';
const UNRENDERED_PLACEHOLDER = /\{\{[^}]+\}\}/g;
const AD_HOC_INPUT_VALUES: Readonly<Record<string, string>> = {
  order: 'See the task appended below.',
  diff: 'Inspect the current repository diff directly with git.',
  gateOutput:
    'No pre-run gate output in ad-hoc mode; run repo checks if needed.',
  feedback: 'None.',
  operatorCommand:
    'Report your result directly to the user (ad-hoc mode; do not run genba operator).',
};

export type HerdrTemplateGuidance = {
  rules: readonly string[];
  skills: readonly string[];
  memoryDir?: string;
};

export type HerdrTemplateInput = {
  project: string;
  prefix?: string;
  operator: string;
  role: RoleDefinition;
  permission: 'read' | 'write';
  launch: InteractiveLaunchSpec;
  guidance: HerdrTemplateGuidance;
  checks?: readonly string[];
  lineName?: string;
};

export type HerdrTemplateOutput = {
  name: string;
  fileName: string;
  content: string;
  warnings: readonly string[];
};

export type HerdrTemplateMeta = {
  generatedBy?: string;
  project?: string;
  role?: string;
  line?: string;
};

const sanitizeSegment = (value: string): string =>
  value
    .toLowerCase()
    .replaceAll(/[^a-z0-9-]+/g, '-')
    .replaceAll(/-+/g, '-')
    .replaceAll(/^-+|-+$/g, '');

const singleLine = (value: string): string =>
  value.replaceAll(/[\r\n]+/g, ' ').trim();

const formatChecks = (checks?: readonly string[]): string => {
  if (checks === undefined || checks.length === 0) return 'None.';
  const items = checks
    .map((check) => singleLine(check))
    .filter((check) => check.length > 0)
    .map((check) => `- ${check}`);
  return items.length > 0 ? items.join('\n') : 'None.';
};

const buildAdHocInputs = (
  input: HerdrTemplateInput,
): Record<string, string> => {
  const inputs: Record<string, string> = {};
  for (const key of Object.keys(input.role.prompt.input)) {
    if (key === 'checks') {
      inputs[key] = formatChecks(input.checks);
      continue;
    }
    inputs[key] = AD_HOC_INPUT_VALUES[key] ?? DEFAULT_INPUT_VALUE;
  }
  return inputs;
};

const formatGuidanceSection = (guidance: HerdrTemplateGuidance): string => {
  const lines: string[] = ['## Repo Guidance'];
  const rules = guidance.rules.map((rule) => rule.trim()).filter(Boolean);
  const skills = guidance.skills.map((skill) => skill.trim()).filter(Boolean);
  const memoryDir = guidance.memoryDir?.trim();

  if (rules.length > 0) {
    lines.push('', 'Rules:');
    for (const rule of rules) {
      lines.push(`- ${rule}`);
    }
  }
  if (skills.length > 0) {
    lines.push('', 'Skills:');
    for (const skill of skills) {
      lines.push(`- ${skill}`);
    }
  }
  if (memoryDir !== undefined && memoryDir.length > 0) {
    lines.push('', `Memory directory: ${memoryDir}`);
  }
  if (lines.length === 1) {
    lines.push('', 'None listed.');
  }
  return lines.join('\n');
};

const buildHeader = (
  input: HerdrTemplateInput,
  sanitizedProject: string,
): string => {
  const operator = singleLine(input.operator);
  const project = singleLine(input.project);
  const lineName =
    input.lineName !== undefined ? singleLine(input.lineName) : '';
  const suffix =
    lineName.length > 0
      ? `(${input.permission}, line ${lineName})`
      : `(${input.permission})`;
  const description = singleLine(
    `Genba ${operator} role for ${project} ${suffix}`,
  );
  const terminal = input.launch.terminal;

  const lines: string[] = [
    HEADER_FENCE,
    `description: ${description}`,
    `command: ${singleLine(input.launch.shellCommand)}`,
  ];

  if (terminal?.ready !== undefined) {
    lines.push(`ready: ${singleLine(terminal.ready)}`);
  }
  if (terminal?.submit !== undefined) {
    lines.push(`submit: ${singleLine(terminal.submit)}`);
  }
  if (terminal?.stop !== undefined) {
    lines.push(`stop: ${singleLine(terminal.stop)}`);
  }
  if (terminal?.pasteGapMs !== undefined) {
    lines.push(`paste_gap_ms: ${terminal.pasteGapMs}`);
  }

  lines.push(
    'generated_by: genba',
    `genba_project: ${sanitizedProject}`,
    `genba_role: ${operator}`,
  );
  if (lineName.length > 0) {
    lines.push(`genba_line: ${lineName}`);
  }
  lines.push(HEADER_FENCE);
  return lines.join('\n');
};

const extractHeaderBlock = (markdown: string): string | null => {
  const normalized = markdown.replaceAll('\r\n', '\n');
  if (!normalized.startsWith(`${HEADER_FENCE}\n`)) return null;
  const rest = normalized.slice(HEADER_FENCE.length + 1);
  if (rest === HEADER_FENCE || rest.startsWith(`${HEADER_FENCE}\n`)) {
    return '';
  }
  const closingIndex = rest.indexOf(`\n${HEADER_FENCE}`);
  if (closingIndex === -1) return null;
  const afterClosing = rest.slice(closingIndex + HEADER_FENCE.length + 1);
  if (afterClosing.length > 0 && !afterClosing.startsWith('\n')) {
    return null;
  }
  return rest.slice(0, closingIndex);
};

export const sanitizeTemplateName = (
  prefix: string,
  operator: string,
): string => {
  const sanitized = sanitizeSegment(`${prefix}-${operator}`)
    .slice(0, MAX_TEMPLATE_NAME_LENGTH)
    .replaceAll(/-+$/g, '');
  if (sanitized.length === 0) {
    throw new Error('template name is empty after sanitization');
  }
  return sanitized;
};

export const compileHerdrTemplate = (
  input: HerdrTemplateInput,
): HerdrTemplateOutput => {
  const warnings: string[] = [];
  const name = sanitizeTemplateName(
    input.prefix ?? input.project,
    input.operator,
  );
  const sanitizedProject = sanitizeSegment(input.project) || 'project';
  const header = buildHeader(input, sanitizedProject);
  const renderedBody = renderRole(input.role, buildAdHocInputs(input)).trim();

  const leftover = renderedBody.match(UNRENDERED_PLACEHOLDER);
  if (leftover !== null) {
    warnings.push(
      `unrendered placeholder(s) remaining in template body: ${[...new Set(leftover)].join(', ')}`,
    );
  }

  const adHocNote = [
    '## Ad-Hoc Mode',
    '',
    'This template runs outside a Genba work-order loop. `genba operator` commands and `.cell/` run files do not apply here; report your findings or result directly to the user.',
  ].join('\n');

  const bodyParts = [
    renderedBody,
    adHocNote,
    formatGuidanceSection(input.guidance),
  ].filter((part) => part.length > 0);

  return {
    name,
    fileName: `${name}.md`,
    content: `${header}\n\n${bodyParts.join('\n\n')}\n`,
    warnings,
  };
};

export const parseHerdrTemplateMeta = (
  markdown: string,
): HerdrTemplateMeta | null => {
  const block = extractHeaderBlock(markdown);
  if (block === null) return null;

  const meta: HerdrTemplateMeta = {};
  if (block.length === 0) return meta;

  for (const line of block.split('\n')) {
    const colon = line.indexOf(':');
    if (colon === -1) continue;
    const key = line.slice(0, colon).trim();
    const value = line.slice(colon + 1).trim();
    if (value.length === 0) continue;
    if (key === 'generated_by') meta.generatedBy = value;
    else if (key === 'genba_project') meta.project = value;
    else if (key === 'genba_role') meta.role = value;
    else if (key === 'genba_line') meta.line = value;
  }
  return meta;
};
