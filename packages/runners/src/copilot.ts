import { z } from 'zod';
import type { RunnerReport } from './runner.port.ts';
import { jsonLinesOf } from './json-lines.ts';
import { promptFor } from './runner.ts';
import type { CommandSpec, RunnerAdapter } from './runner.ts';

const BINARY = 'copilot';
// Deny rule `write` blocks file edits (apply_patch) while shell stays allowed for `genba operator`.
// Variadic flag: must stay last in argv.
const READ_DENY_ARGS = ['--deny-tool', 'write'];
const count = z.number().int().min(0);
const metricSchema = z.object({
  inputTokens: count.default(0),
  outputTokens: count.default(0),
  cacheReadTokens: count.default(0),
  cacheWriteTokens: count.default(0),
});
const eventSchema = z.object({
  sessionId: z.string().min(1).optional(),
  session_id: z.string().min(1).optional(),
  modelMetrics: z
    .record(z.string(), z.object({ usage: metricSchema.optional() }))
    .optional(),
  usage: z
    .object({
      input_tokens: count.optional(),
      output_tokens: count.optional(),
      cache_read_tokens: count.optional(),
      cache_write_tokens: count.optional(),
      inputTokens: count.optional(),
      outputTokens: count.optional(),
      cacheReadTokens: count.optional(),
      cacheWriteTokens: count.optional(),
    })
    .optional(),
});

const permissionArgs = ({
  permission,
}: Pick<CommandSpec, 'permission'>): string[] =>
  permission === 'read' ? READ_DENY_ARGS : [];

const modelArgs = ({ model }: Pick<CommandSpec, 'model'>): string[] =>
  model === undefined ? [] : ['--model', model];

const buildArgv = (spec: CommandSpec): string[] => [
  BINARY,
  '-p',
  promptFor(spec.promptFile),
  '--allow-all-tools',
  '--no-ask-user',
  '--trust-folder',
  '--output-format',
  'json',
  ...modelArgs(spec),
  ...permissionArgs(spec),
];

const parseOutput = (log: string): RunnerReport => {
  const report: RunnerReport = {};
  let sessionId: string | undefined;
  for (const line of jsonLinesOf(log)) {
    const parsed = eventSchema.safeParse(line);
    if (!parsed.success) continue;
    const data = parsed.data;
    sessionId ??= data.sessionId ?? data.session_id;
    if (data.modelMetrics !== undefined) {
      const totals = {
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
      };
      let found = false;
      for (const entry of Object.values(data.modelMetrics)) {
        if (entry.usage === undefined) continue;
        found = true;
        totals.inputTokens += entry.usage.inputTokens;
        totals.outputTokens += entry.usage.outputTokens;
        totals.cacheReadTokens += entry.usage.cacheReadTokens;
        totals.cacheWriteTokens += entry.usage.cacheWriteTokens;
      }
      if (found) report.usage = totals;
    } else if (data.usage !== undefined) {
      const inputTokens = data.usage.inputTokens ?? data.usage.input_tokens;
      const outputTokens = data.usage.outputTokens ?? data.usage.output_tokens;
      if (inputTokens !== undefined && outputTokens !== undefined) {
        report.usage = {
          inputTokens,
          outputTokens,
          cacheReadTokens:
            data.usage.cacheReadTokens ?? data.usage.cache_read_tokens ?? 0,
          cacheWriteTokens:
            data.usage.cacheWriteTokens ?? data.usage.cache_write_tokens ?? 0,
        };
      }
    }
  }
  if (sessionId !== undefined) {
    report.session = {
      id: sessionId,
      command: `${BINARY} --resume=${sessionId}`,
    };
  }
  return report;
};

export const copilotRunner: RunnerAdapter = {
  name: BINARY,
  binary: BINARY,
  restrictsReadMode: true,
  authEnv: ['COPILOT_*'],
  buildInteractiveLaunch: (spec) => [
    BINARY,
    '--allow-all-tools',
    '--trust-folder',
    ...modelArgs(spec),
    ...permissionArgs(spec),
  ],
  terminalProfile: { ready: 'quiet' },
  buildHeadlessCommand: buildArgv,
  parseOutput,
};
