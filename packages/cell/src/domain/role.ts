import { parsePrompt, renderPrompt } from '@repo/prompt/prompt';
import { z } from 'zod';
import type { GuidanceEntry } from './guidance.ts';
import {
  isAssetName,
  isEscapingPath,
  rulePathsOf,
  skillPathOf,
} from '@repo/line/runtime-paths';

const CONVENTIONAL_SUBJECT =
  /^(feat|fix|docs|style|refactor|perf|test|build|ci|chore|revert)\([^()\s]+\)!?: \S.*$/;
const BUILTIN_EXTENDS = /^builtin:([a-z0-9][a-z0-9_-]*)$/i;
const GLOB_CHARS = /[*?]/;
const DEFAULT_CHECK_TIMEOUT = '30s';
const DURATION = /^([1-9]\d*)(s|m|h)$/;
const MS_PER_UNIT: Record<string, number> = {
  s: 1_000,
  m: 60_000,
  h: 3_600_000,
};

const outputSpecSchema = z.object({
  file: z.string().min(1),
  requiredHeadings: z.array(z.string().min(1)).optional(),
  format: z.enum(['conventional']).optional(),
});

const isSafeRuleSegment = (part: string): boolean =>
  part !== '' &&
  part !== '.' &&
  part !== '..' &&
  (part === '**' || /^[a-z0-9*?._-]+$/i.test(part));

const rulePaths = z
  .array(
    z
      .string()
      .refine(
        (path) =>
          !isEscapingPath(path) && path.split('/').every(isSafeRuleSegment),
        'use a file, folder, or glob inside the rules folder',
      ),
  )
  .default([]);

// Names become file paths, so they must not escape their folder; `*` selects all skills.
const skillNames = z
  .array(
    z
      .string()
      .refine(
        (name) => name === '*' || isAssetName(name),
        'use a plain skill name or "*"',
      ),
  )
  .default([]);

const checkTimeoutMs = z
  .string()
  .regex(DURATION, 'use a duration such as 30s, 40m or 1h')
  .default(DEFAULT_CHECK_TIMEOUT)
  .transform((value) => {
    const [, amount, unit = ''] = DURATION.exec(value)!;
    return Number(amount) * (MS_PER_UNIT[unit] ?? 0);
  });

const guardCheckSchema = z
  .strictObject({
    exec: z.string().trim().min(1),
    timeout: checkTimeoutMs,
  })
  .transform(({ exec, timeout }) => ({ exec, timeoutMs: timeout }));

const guardsSchema = z.object({
  requireDiff: z.boolean().default(false),
  preserveCommits: z.boolean().default(false),
  forbidPaths: z.array(z.string().min(1)).default([]),
  allowPaths: z.array(z.string().min(1)).default([]),
  checks: z.array(guardCheckSchema).default([]),
});

const roleConfigSchema = z.object({
  extends: z
    .string()
    .regex(BUILTIN_EXTENDS, 'extends must be "builtin:<role>"')
    .optional(),
  rules: rulePaths,
  skills: skillNames,
  outputs: z.record(z.string(), outputSpecSchema).default({}),
  guards: guardsSchema.default({
    requireDiff: false,
    preserveCommits: false,
    forbidPaths: [],
    allowPaths: [],
    checks: [],
  }),
});

export type RoleGuardCheck = z.infer<typeof guardCheckSchema>;
export type RoleOutputSpec = z.infer<typeof outputSpecSchema>;
export type RoleConfig = z.infer<typeof roleConfigSchema>;

export type RoleDefinition = {
  prompt: ReturnType<typeof parsePrompt>;
  config: RoleConfig;
};

export type RoleGuardSnapshot = {
  /** changed since the station started */
  changedPaths: readonly string[];
  /** changed since the order's base, by any attempt */
  orderPaths: readonly string[];
  outputs: Readonly<Record<string, string | undefined>>;
  rebaseInProgress?: boolean;
  isClean?: boolean;
};

const matchesForbidPattern = (filePath: string, pattern: string): boolean =>
  new Bun.Glob(pattern).match(filePath.replaceAll('\\', '/'));

const hasHeading = (markdown: string, heading: string): boolean => {
  const target = heading.trim().toLowerCase();
  return markdown
    .replaceAll('\r\n', '\n')
    .split('\n')
    .some((line) => {
      const match = /^#{1,6}\s+(.+?)\s*$/.exec(line);
      return match?.[1]?.toLowerCase() === target;
    });
};

const mergeExtendedRole = (
  base: RoleDefinition,
  childPrompt: ReturnType<typeof parsePrompt>,
  childConfig: RoleConfig,
): RoleDefinition => {
  const raw = childPrompt.config;
  const rawGuards =
    typeof raw['guards'] === 'object' && raw['guards'] !== null
      ? (raw['guards'] as Record<string, unknown>)
      : {};
  const extraBody = childPrompt.body.trim();
  return {
    prompt: {
      ...base.prompt,
      id: childPrompt.id,
      input: { ...base.prompt.input, ...childPrompt.input },
      config: { ...base.prompt.config, ...childPrompt.config },
      body:
        extraBody.length > 0
          ? `${base.prompt.body.trimEnd()}\n\n${childPrompt.body.trimStart()}`
          : base.prompt.body,
    },
    config: {
      extends: childConfig.extends,
      rules: 'rules' in raw ? childConfig.rules : base.config.rules,
      skills: 'skills' in raw ? childConfig.skills : base.config.skills,
      outputs: { ...base.config.outputs, ...childConfig.outputs },
      guards: {
        requireDiff:
          'requireDiff' in rawGuards
            ? childConfig.guards.requireDiff
            : base.config.guards.requireDiff,
        preserveCommits:
          'preserveCommits' in rawGuards
            ? childConfig.guards.preserveCommits
            : base.config.guards.preserveCommits,
        forbidPaths:
          'forbidPaths' in rawGuards
            ? childConfig.guards.forbidPaths
            : base.config.guards.forbidPaths,
        allowPaths:
          'allowPaths' in rawGuards
            ? childConfig.guards.allowPaths
            : base.config.guards.allowPaths,
        checks:
          'checks' in rawGuards
            ? childConfig.guards.checks
            : base.config.guards.checks,
      },
    },
  };
};

export const parseRole = (
  markdown: string,
  builtins?: Readonly<Record<string, string>>,
): RoleDefinition => {
  const prompt = parsePrompt(markdown);
  if (prompt.stage !== 'runtime') {
    throw new Error(`role "${prompt.id}" must declare stage: runtime`);
  }
  const config = roleConfigSchema.parse(prompt.config);
  if (config.extends === undefined) return { prompt, config };
  const baseName = BUILTIN_EXTENDS.exec(config.extends)?.[1] ?? '';
  const baseSource = builtins?.[baseName];
  if (baseSource === undefined) {
    throw new Error(`role "${prompt.id}" extends unknown "${config.extends}"`);
  }
  return mergeExtendedRole(parseRole(baseSource), prompt, config);
};

export const guidanceOf = (
  { config }: RoleDefinition,
  dirs: { rules: string; skills: string },
): { rules: GuidanceEntry[]; skills: GuidanceEntry[] } => ({
  rules: config.rules.map((name): GuidanceEntry => {
    if (name === '*')
      return { kind: 'glob', baseDir: dirs.rules, pattern: '**' };
    if (GLOB_CHARS.test(name)) {
      return { kind: 'glob', baseDir: dirs.rules, pattern: name };
    }
    return { kind: 'exact', candidates: rulePathsOf(dirs.rules, name) };
  }),
  skills: config.skills.map((name): GuidanceEntry =>
    name === '*'
      ? { kind: 'glob', baseDir: dirs.skills, pattern: '*/SKILL.md' }
      : { kind: 'exact', candidates: [skillPathOf(dirs.skills, name)] },
  ),
});

export const renderRole = (
  role: RoleDefinition,
  inputs: Record<string, unknown>,
): string => renderPrompt(role.prompt, { inputs });

export const validateRoleGuards = (
  role: RoleDefinition,
  snapshot: RoleGuardSnapshot,
  permission: 'read' | 'write',
): string[] => {
  const violations: string[] = [];
  const { guards, outputs } = role.config;

  if (permission === 'read' && snapshot.changedPaths.length > 0) {
    violations.push(
      `read-only role "${role.prompt.id}" modified repository files: ${snapshot.changedPaths.join(', ')}`,
    );
  }

  if (guards.requireDiff && snapshot.orderPaths.length === 0) {
    violations.push(
      `role "${role.prompt.id}" requires repository changes but diff is empty`,
    );
  }

  if (guards.preserveCommits) {
    if (snapshot.rebaseInProgress) {
      violations.push(
        `role "${role.prompt.id}" cannot finish while a rebase is still in progress`,
      );
    }
    if (snapshot.isClean === false) {
      violations.push(
        `role "${role.prompt.id}" requires a clean worktree after rebase`,
      );
    }
  }

  for (const path of snapshot.changedPaths) {
    if (
      guards.allowPaths.length > 0 &&
      !guards.allowPaths.some((pattern) => matchesForbidPattern(path, pattern))
    ) {
      violations.push(
        `path "${path}" is outside allowed paths (${guards.allowPaths.join(', ')})`,
      );
    }
    for (const pattern of guards.forbidPaths) {
      if (matchesForbidPattern(path, pattern)) {
        violations.push(`path "${path}" is forbidden by pattern "${pattern}"`);
      }
    }
  }

  for (const [name, spec] of Object.entries(outputs)) {
    const content = snapshot.outputs[spec.file];
    if (content === undefined || content.trim().length === 0) {
      violations.push(`missing required output "${name}" (${spec.file})`);
      continue;
    }
    for (const heading of spec.requiredHeadings ?? []) {
      if (!hasHeading(content, heading)) {
        violations.push(
          `output "${spec.file}" missing required heading "${heading}"`,
        );
      }
    }
    if (spec.format === 'conventional') {
      const firstLine = content.replaceAll('\r\n', '\n').trim().split('\n')[0];
      if (firstLine === undefined || !CONVENTIONAL_SUBJECT.test(firstLine)) {
        violations.push(
          `output "${spec.file}" first line must be conventional "type(scope): title"`,
        );
      }
    }
  }

  return violations;
};
