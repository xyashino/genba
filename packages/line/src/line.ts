import { parse } from 'yaml';
import { z } from 'zod';

const DEFAULT_TIMEOUT = '30m';
const DURATION = /^([1-9]\d*)(s|m|h)$/;
const MS_PER_UNIT: Record<string, number> = {
  s: 1_000,
  m: 60_000,
  h: 3_600_000,
};
// Ids genba itself schedules.
const RESERVED_STATIONS: readonly string[] = [
  'deliver',
  'mechanic',
  'escalate',
];

const text = z.string().trim().min(1);

const timeoutMs = z
  .string()
  .regex(DURATION, 'use a duration such as 30s, 40m or 1h')
  .default(DEFAULT_TIMEOUT)
  .transform((value) => {
    const [, amount, unit = ''] = DURATION.exec(value)!;
    return Number(amount) * (MS_PER_UNIT[unit] ?? 0);
  });

// Strict everywhere: a key genba would ignore must not look like it works.
const hookSchema = z
  .strictObject({ timeout: timeoutMs, exec: z.array(text).min(1) })
  .transform(({ timeout, exec }) => ({ timeoutMs: timeout, exec }));

export const agentSchema = z
  .strictObject({
    profile: text,
    runner: text,
    /** omitted: the CLI uses its own default */
    model: text.optional(),
    timeout: timeoutMs,
    permission: z.enum(['read', 'write']),
  })
  .transform(({ timeout, ...agent }) => ({
    ...agent,
    timeoutMs: timeout,
  }));

const agentOverrideSchema = z
  .strictObject({
    profile: text.optional(),
    runner: text.optional(),
    model: text.nullable().optional(),
    timeout: z
      .string()
      .regex(DURATION, 'use a duration such as 30s, 40m or 1h')
      .transform((value) => {
        const [, amount, unit = ''] = DURATION.exec(value)!;
        return Number(amount) * (MS_PER_UNIT[unit] ?? 0);
      })
      .optional(),
    permission: z.enum(['read', 'write']).optional(),
  })
  .transform(({ timeout, ...override }) => ({
    ...override,
    ...(timeout !== undefined ? { timeoutMs: timeout } : {}),
  }));

const onFailSchema = z.strictObject({
  retry: text,
  max: z.number().int().min(1),
});

const operatorStationSchema = z.strictObject({
  id: text,
  kind: z.literal('operator'),
  operator: text,
  inputs: z.array(text).default([]),
  locks: z.array(text).default([]),
  maxConcurrency: z.number().int().min(1).optional(),
  onFail: onFailSchema.optional(),
});

const inspectionStationSchema = z
  .strictObject({
    id: text,
    kind: z.literal('inspection'),
    timeout: timeoutMs,
    exec: z.array(text).default([]),
    locks: z.array(text).default([]),
    maxConcurrency: z.number().int().min(1).optional(),
    onFail: onFailSchema.optional(),
  })
  .transform(({ timeout, ...station }) => ({
    ...station,
    timeoutMs: timeout,
  }));

const rawLineSchema = z.strictObject({
  name: text,
  description: text,
  changeover: z
    .strictObject({
      /** runs in the main checkout, before a worktree is created */
      root: hookSchema.optional(),
      /** runs in each new worktree, before its first station */
      worktree: hookSchema.optional(),
    })
    .default({}),
  operators: z.record(text, agentOverrideSchema).default({}),
  /** omitted: the repo's `.genba/config.json` mechanic applies */
  mechanic: agentSchema.optional(),
  stations: z
    .array(
      z.discriminatedUnion('kind', [
        operatorStationSchema,
        inspectionStationSchema,
      ]),
    )
    .min(1),
  deliver: z.strictObject({
    commit: text.optional(),
    report: text,
    to: z.enum(['new-pr', 'branch']).default('new-pr'),
    requireAdr: z.boolean().default(false),
  }),
});

export type AgentDefinition = z.infer<typeof agentSchema>;
export type StationDefinition = z.infer<
  typeof rawLineSchema
>['stations'][number];
export type OperatorStation = Extract<StationDefinition, { kind: 'operator' }>;
export type InspectionStation = Extract<
  StationDefinition,
  { kind: 'inspection' }
>;
export type Hook = NonNullable<
  z.infer<typeof rawLineSchema>['changeover']['root']
>;
export type LineDefinition = Omit<
  z.infer<typeof rawLineSchema>,
  'operators'
> & {
  operators: Record<string, AgentDefinition>;
};

type AgentOverride = z.infer<typeof agentOverrideSchema>;

const resolveOperator = (
  name: string,
  override: AgentOverride,
  base: AgentDefinition | undefined,
  problem: (message: string) => void,
): AgentDefinition | null => {
  const profile = override.profile ?? base?.profile;
  const runner = override.runner ?? base?.runner;
  const permission = override.permission ?? base?.permission;
  const timeoutMsValue =
    override.timeoutMs ??
    base?.timeoutMs ??
    Number(DEFAULT_TIMEOUT.slice(0, -1)) * 60_000;
  const missing = [
    ...(profile === undefined ? ['profile'] : []),
    ...(runner === undefined ? ['runner'] : []),
    ...(permission === undefined ? ['permission'] : []),
  ];
  if (missing.length > 0) {
    problem(
      `operator "${name}" is missing required field(s): ${missing.join(', ')}`,
    );
    return null;
  }
  const model =
    override.model === null ? undefined : (override.model ?? base?.model);
  return {
    profile: profile!,
    runner: runner!,
    ...(model !== undefined ? { model } : {}),
    timeoutMs: timeoutMsValue,
    permission: permission!,
  };
};

const lineSchemaWith = (repoOperators: Record<string, AgentDefinition>) =>
  rawLineSchema.transform((line, context): LineDefinition => {
    const problem = (message: string): void => {
      context.addIssue({ code: 'custom', message });
    };
    const operators: Record<string, AgentDefinition> = {};
    for (const [name, override] of Object.entries(line.operators)) {
      const base = Object.hasOwn(repoOperators, name)
        ? repoOperators[name]
        : undefined;
      const resolved = resolveOperator(name, override, base, problem);
      if (resolved !== null) operators[name] = resolved;
    }
    const ids = line.stations.map((station) => station.id);
    for (const [index, station] of line.stations.entries()) {
      if (ids.indexOf(station.id) !== index) {
        problem(`station id "${station.id}" is used twice`);
      }
      if (RESERVED_STATIONS.includes(station.id)) {
        problem(`station id "${station.id}" is reserved`);
      }
      if (
        station.kind === 'operator' &&
        !Object.hasOwn(operators, station.operator)
      ) {
        if (Object.hasOwn(repoOperators, station.operator)) {
          operators[station.operator] = repoOperators[station.operator]!;
        } else {
          problem(
            `station "${station.id}" names unknown operator "${station.operator}"`,
          );
        }
      }
      const retry = station.onFail?.retry;
      if (retry !== undefined && !ids.slice(0, index + 1).includes(retry)) {
        problem(
          `station "${station.id}" must retry itself or an earlier station, not "${retry}"`,
        );
      }
    }
    return { ...line, operators };
  });

export const parseLine = (
  yamlText: string,
  repoOperators: Record<string, AgentDefinition> = {},
): LineDefinition => lineSchemaWith(repoOperators).parse(parse(yamlText));

export const operatorOf = (
  line: LineDefinition,
  station: OperatorStation,
): AgentDefinition => line.operators[station.operator]!;

export const agentsOf = (line: LineDefinition): AgentDefinition[] => [
  ...Object.values(line.operators),
  ...(line.mechanic ? [line.mechanic] : []),
];

export const checksOfLine = (line: LineDefinition): string[] =>
  line.stations.flatMap((station) =>
    station.kind === 'inspection' ? station.exec : [],
  );
