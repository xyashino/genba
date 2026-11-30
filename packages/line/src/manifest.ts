import { forgeProviderSchema } from '@repo/contracts/enums';
import { z } from 'zod';
import { agentSchema } from './line.ts';
import {
  DEFAULT_GUIDANCE_DIRS,
  WIKI_DIR,
  isEscapingPath,
  toPosixPath,
} from './runtime-paths.ts';

const DEFAULT_DREAM_EVERY_MERGED = 5;
export const HERDR_WINDOWS_MESSAGE =
  'herdr is not supported on Windows: set "herdr": false in the repo config to run agents headless';
const nonEmptyTrimmed = z.string().trim().min(1);
/** Inherited by every line that omits `mechanic`; `genba init` writes it into the manifest. */
export const DEFAULT_MECHANIC: AgentInput = {
  profile: 'mechanic',
  runner: 'claude',
  model: 'sonnet',
  timeout: '20m',
  permission: 'read',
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

export const repoManifestSchema = z.object({
  project: nonEmptyTrimmed,
  /** folder holding the `<name>.md` files that roles list under `rules` */
  rules: repoDir(DEFAULT_GUIDANCE_DIRS.rules),
  /** folder holding the `<name>/SKILL.md` files that roles list under `skills` */
  skills: repoDir(DEFAULT_GUIDANCE_DIRS.skills),
  /** folder holding the repo knowledge wiki pages */
  wiki: repoDir(WIKI_DIR),
  /** run agents interactively in herdr panes instead of headless */
  herdr: z.boolean().default(false),
  /** `prefault` parses the default, so the agent gets the same transforms as a written one */
  mechanic: agentSchema.prefault(DEFAULT_MECHANIC),
  dream: z
    .object({
      everyMerged: z
        .number()
        .int()
        .min(1)
        .max(100)
        .default(DEFAULT_DREAM_EVERY_MERGED),
    })
    .default({ everyMerged: DEFAULT_DREAM_EVERY_MERGED }),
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
});

export type RepoManifest = z.infer<typeof repoManifestSchema>;

export const parseRepoManifest = (raw: unknown): RepoManifest =>
  repoManifestSchema.parse(raw);
