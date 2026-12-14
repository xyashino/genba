import { forgeProviderSchema } from '@repo/contracts/enums';
import { z } from 'zod';
import { agentSchema } from './line.ts';
import {
  DEFAULT_GUIDANCE_DIRS,
  MEMORY_DIR,
  isEscapingPath,
  toPosixPath,
} from './runtime-paths.ts';

const DEFAULT_DREAM_EVERY_MERGED = 5;
const DEFAULT_DREAM_KEEP_RUNS_DAYS = 30;
const nonEmptyTrimmed = z.string().trim().min(1);
const envName = z
  .string()
  .regex(/^[A-Za-z_][A-Za-z0-9_]*$/, 'use a plain variable name')
  .refine(
    (name) => !name.startsWith('GENBA_'),
    'GENBA_ variables are reserved',
  );
/** Inherited by every line that omits `mechanic`; `genba init` writes it into the manifest. */
export const DEFAULT_MECHANIC: AgentInput = {
  profile: 'mechanic',
  runner: 'claude',
  model: 'sonnet',
  timeout: '20m',
  permission: 'read',
};
/** Default repo-wide operators written by `genba init` and inherited by lines. */
export const DEFAULT_OPERATORS: Record<string, AgentInput> = {
  planner: {
    profile: 'planner',
    runner: 'claude',
    model: 'sonnet',
    timeout: '20m',
    permission: 'read',
  },
  builder: {
    profile: 'builder',
    runner: 'claude',
    model: 'haiku',
    timeout: '60m',
    permission: 'write',
  },
  doctor: {
    profile: 'doctor',
    runner: 'claude',
    model: 'sonnet',
    timeout: '20m',
    permission: 'read',
  },
  kaizen: {
    profile: 'kaizen',
    runner: 'claude',
    model: 'sonnet',
    timeout: '30m',
    permission: 'write',
  },
};

type AgentInput = z.input<typeof agentSchema>;

// Agents read these inside their worktree, so the folder must be part of the repo.
const repoDir = (fallback: string) =>
  nonEmptyTrimmed
    .transform((dir) =>
      toPosixPath(dir)
        .replace(/^(\.\/)+/, '')
        .replace(/\/+$/, ''),
    )
    .refine(
      (dir) => dir !== '' && !isEscapingPath(dir),
      'use a folder inside the repo',
    )
    .default(fallback);

export const repoManifestSchema = z
  .object({
    project: nonEmptyTrimmed,
    /** folder holding the `<name>.md` files that roles list under `rules` */
    rules: repoDir(DEFAULT_GUIDANCE_DIRS.rules),
    /** folder holding the `<name>/SKILL.md` files that roles list under `skills` */
    skills: repoDir(DEFAULT_GUIDANCE_DIRS.skills),
    /** folder holding repo memory: `knowledge/`, `notes/`, `sessions/` */
    memory: repoDir(MEMORY_DIR),
    // Unknown keys are ignored, so an old custom folder would be dropped silently.
    wiki: z.undefined({ error: 'renamed to "memory"' }).optional(),
    /** run agents interactively in herdr panes instead of headless */
    herdr: z.boolean().default(false),
    /** parent variables passed to agents and checks, on top of the base and runner auth lists */
    envAllowlist: z.array(envName).default([]),
    /** repo-wide operators inherited by every line unless overridden per line */
    operators: z.record(nonEmptyTrimmed, agentSchema).default({}),
    /** falls back to `operators.mechanic`, then `DEFAULT_MECHANIC` */
    mechanic: agentSchema.optional(),
    dream: z
      .object({
        everyMerged: z
          .number()
          .int()
          .min(1)
          .max(100)
          .default(DEFAULT_DREAM_EVERY_MERGED),
        /** how long full logs of consolidated runs stay on this machine */
        keepRunsDays: z
          .number()
          .int()
          .min(0)
          .max(3650)
          .default(DEFAULT_DREAM_KEEP_RUNS_DAYS),
      })
      .prefault({}),
    git: z
      .object({
        provider: forgeProviderSchema.default('github'),
        host: nonEmptyTrimmed.optional(),
        baseBranch: nonEmptyTrimmed.default('main'),
      })
      .default({ provider: 'github', baseBranch: 'main' }),
    defaults: z
      .object({
        line: nonEmptyTrimmed.default('standard'),
        cells: z.number().int().min(1).max(32).default(1),
        minRemainingUsagePct: z.number().min(0).max(100).default(10),
      })
      .default({
        line: 'standard',
        cells: 1,
        minRemainingUsagePct: 10,
      }),
  })
  .transform(({ mechanic, ...manifest }) => ({
    ...manifest,
    mechanic:
      mechanic ??
      (Object.hasOwn(manifest.operators, 'mechanic')
        ? manifest.operators['mechanic']!
        : agentSchema.parse(DEFAULT_MECHANIC)),
  }));

export type RepoManifest = z.infer<typeof repoManifestSchema>;

export const parseRepoManifest = (raw: unknown): RepoManifest =>
  repoManifestSchema.parse(raw);
