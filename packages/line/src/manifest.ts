import { forgeProviderSchema } from '@repo/contracts/enums';
import { z } from 'zod';
import { agentSchema } from './line.ts';
import {
  DEFAULT_GUIDANCE_DIRS,
  MEMORY_DIR,
  isEscapingPath,
  toPosixPath,
} from './runtime-paths.ts';

const SEMVER_RE = /^(\d+)\.(\d+)\.(\d+)$/;
const nonEmptyTrimmed = z.string().trim().min(1);
const semverString = z
  .string()
  .regex(SEMVER_RE, 'use a valid major.minor.patch semver version');
const envName = z
  .string()
  .regex(/^[A-Za-z_][A-Za-z0-9_]*$/, 'use a plain variable name')
  .refine(
    (name) => !name.startsWith('GENBA_'),
    'GENBA_ variables are reserved',
  );
export const CONFIG_VERSION = 1;
export const MIN_SUPPORTED_CONFIG_VERSION = 0;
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
  rebaser: {
    profile: 'rebaser',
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

const memoryConfigSchema = z
  .union([
    repoDir(MEMORY_DIR).transform((dir) => ({
      enabled: true,
      dir,
      autoUpdate: false,
    })),
    z.object({
      enabled: z.boolean().default(true),
      dir: repoDir(MEMORY_DIR),
      autoUpdate: z.boolean().default(false),
    }),
  ])
  .default({ enabled: true, dir: MEMORY_DIR, autoUpdate: false });

export const herdrModeSchema = z.literal('core', {
  error: 'use "core"',
});

export const repoManifestSchema = z
  .object({
    configVersion: z.number().int().min(0).optional(),
    minGenbaVersion: semverString.optional(),
    project: nonEmptyTrimmed,
    /** folder holding the `<name>.md` files that roles list under `rules` */
    rules: repoDir(DEFAULT_GUIDANCE_DIRS.rules),
    /** folder holding the `<name>/SKILL.md` files that roles list under `skills` */
    skills: repoDir(DEFAULT_GUIDANCE_DIRS.skills),
    /** repo memory config: enabled flag, folder (`knowledge/`, `notes/`, `decisions/`), and in-MR autoUpdate */
    memory: memoryConfigSchema,
    // Unknown keys are ignored, so an old custom folder would be dropped silently.
    wiki: z.undefined({ error: 'renamed to "memory"' }).optional(),
    /** run agents in herdr-core terminals */
    herdr: herdrModeSchema.default('core'),
    /** parent variables passed to agents and checks, on top of the base and runner auth lists */
    envAllowlist: z.array(envName).default([]),
    /** repo-wide operators inherited by every line unless overridden per line */
    operators: z.record(nonEmptyTrimmed, agentSchema).default({}),
    /** falls back to `operators.mechanic`, then `DEFAULT_MECHANIC` */
    mechanic: agentSchema.optional(),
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

export type HerdrMode = z.infer<typeof herdrModeSchema>;

export type MemoryConfig = z.infer<typeof memoryConfigSchema>;

export type RepoManifest = z.infer<typeof repoManifestSchema>;

export type ParseRepoManifestOptions = {
  cliVersion?: string | null;
};

export type ConfigMigrationResult = {
  config: Record<string, unknown>;
  fromVersion: number;
  toVersion: number;
  changed: boolean;
};

type MigrationStep = (
  input: Record<string, unknown>,
) => Record<string, unknown>;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const parseSemver = (value: string): [number, number, number] | null => {
  const match = SEMVER_RE.exec(value.trim());
  if (match === null) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
};

const compareSemver = (left: string, right: string): number | null => {
  const a = parseSemver(left);
  const b = parseSemver(right);
  if (a === null || b === null) return null;
  for (let i = 0; i < 3; i += 1) {
    if (a[i]! !== b[i]!) return a[i]! < b[i]! ? -1 : 1;
  }
  return 0;
};

const assertSupportedVersion = (raw: Record<string, unknown>): number => {
  const version = raw['configVersion'];
  if (version === undefined) return 0;
  if (typeof version !== 'number' || !Number.isInteger(version)) {
    throw new Error('configVersion must be a non-negative integer');
  }
  if (version < MIN_SUPPORTED_CONFIG_VERSION) {
    throw new Error(
      `configVersion ${version} is not supported (minimum supported is ${MIN_SUPPORTED_CONFIG_VERSION})`,
    );
  }
  if (version > CONFIG_VERSION) {
    throw new Error(
      `configVersion ${version} requires a newer genba CLI; run \`genba update\``,
    );
  }
  return version;
};

const migrate0To1: MigrationStep = (input) => {
  const next: Record<string, unknown> = { ...input, configVersion: 1 };
  if (typeof input['memory'] === 'string') {
    next['memory'] = {
      enabled: true,
      dir: input['memory'],
      autoUpdate: false,
    };
  }
  return next;
};

const migrationFor = (version: number): MigrationStep | undefined => {
  switch (version) {
    case 0:
      return migrate0To1;
    default:
      return undefined;
  }
};

export const migrateManifestConfig = (raw: unknown): ConfigMigrationResult => {
  if (!isRecord(raw)) {
    throw new Error('config must be a JSON object');
  }
  const fromVersion = assertSupportedVersion(raw);
  let current: Record<string, unknown> = raw;
  let version = fromVersion;
  let changed = false;
  while (version < CONFIG_VERSION) {
    const step = migrationFor(version);
    if (step === undefined) {
      throw new Error(
        `missing migration step from configVersion ${version} to ${version + 1}`,
      );
    }
    current = step(current);
    version += 1;
    changed = true;
  }
  if (current['herdr'] === false || current['herdr'] === true) {
    current = { ...current, herdr: 'core' };
    changed = true;
  }
  return {
    config: current,
    fromVersion,
    toVersion: version,
    changed,
  };
};

export const parseRepoManifest = (
  raw: unknown,
  options?: ParseRepoManifestOptions,
): RepoManifest => {
  const migrated = migrateManifestConfig(raw).config;
  const manifest = repoManifestSchema.parse(migrated);
  const cliVersion = options?.cliVersion;
  if (manifest.minGenbaVersion !== undefined && cliVersion) {
    const comparison = compareSemver(cliVersion, manifest.minGenbaVersion);
    if (comparison !== null && comparison < 0) {
      throw new Error(
        `config requires genba >= ${manifest.minGenbaVersion}, running ${cliVersion}; run \`genba update\``,
      );
    }
  }
  return manifest;
};

export const memoryOperatorOf = (
  manifest: RepoManifest,
): z.infer<typeof agentSchema> =>
  Object.hasOwn(manifest.operators, 'kaizen')
    ? manifest.operators['kaizen']!
    : agentSchema.parse(DEFAULT_OPERATORS['kaizen']);
