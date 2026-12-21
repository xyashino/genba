import { z } from 'zod';
import type { RunnerReport } from './runner.port.ts';
import { jsonLinesOf } from './json-lines.ts';
import { parseModelLines, promptFor } from './runner.ts';
import type { CommandSpec, RunnerAdapter } from './runner.ts';

const BINARY = 'agy';
const CONVERSATION_RE = /agy\s+--conversation(?:=|\s+)([A-Za-z0-9_-]+)/;
const count = z.number().int().min(0);
const usageSchema = z.object({
  input_tokens: count,
  output_tokens: count,
  cache_read_tokens: count.optional(),
  cache_read_input_tokens: count.optional(),
  cache_write_tokens: count.optional(),
  cache_creation_input_tokens: count.optional(),
});
const resultSchema = z.object({
  conversation_id: z.string().min(1).optional(),
  conversationId: z.string().min(1).optional(),
  session_id: z.string().min(1).optional(),
  total_cost_usd: z.number().min(0).optional(),
  cost_usd: z.number().min(0).optional(),
  usage: usageSchema.optional(),
});

const modelArgs = ({ model }: Pick<CommandSpec, 'model'>): string[] =>
  model === undefined ? [] : ['--model', model];

const parseOutput = (log: string): RunnerReport => {
  const report: RunnerReport = {};
  let sessionId: string | undefined;
  for (const line of jsonLinesOf(log).reverse()) {
    const parsed = resultSchema.safeParse(line);
    if (!parsed.success) continue;
    const data = parsed.data;
    const id = data.conversation_id ?? data.conversationId ?? data.session_id;
    if (id !== undefined && sessionId === undefined) sessionId = id;
    if (data.usage !== undefined && report.usage === undefined) {
      report.usage = {
        inputTokens: data.usage.input_tokens,
        outputTokens: data.usage.output_tokens,
        cacheReadTokens:
          data.usage.cache_read_tokens ??
          data.usage.cache_read_input_tokens ??
          0,
        cacheWriteTokens:
          data.usage.cache_write_tokens ??
          data.usage.cache_creation_input_tokens ??
          0,
      };
    }
    const cost = data.total_cost_usd ?? data.cost_usd;
    if (cost !== undefined && report.costUsd === undefined) {
      report.costUsd = cost;
    }
  }
  sessionId ??= CONVERSATION_RE.exec(log)?.[1];
  if (sessionId !== undefined) {
    report.session = {
      id: sessionId,
      command: `${BINARY} --conversation=${sessionId}`,
    };
  }
  return report;
};

export const antigravityRunner: RunnerAdapter = {
  name: 'antigravity',
  binary: BINARY,
  // `--mode plan` stops every shell call, so `genba operator` cannot run; `--sandbox` blocks nothing extra
  restrictsReadMode: false,
  authEnv: ['GOOGLE_*', 'GEMINI_*', 'ANTIGRAVITY_*'],
  buildInteractiveCommand: (spec) => [
    BINARY,
    '--new-project',
    '--mode',
    'auto',
    '--dangerously-skip-permissions',
    ...modelArgs(spec),
    '-i',
    promptFor(spec.promptFile),
  ],
  buildInteractiveLaunch: (spec) => [
    BINARY,
    '--new-project',
    '--mode',
    'auto',
    '--dangerously-skip-permissions',
    ...modelArgs(spec),
  ],
  terminalProfile: { ready: 'quiet' },
  buildHeadlessCommand: (spec) => [
    BINARY,
    '--new-project',
    '--mode',
    'auto',
    '--dangerously-skip-permissions',
    '--output-format',
    'json',
    ...modelArgs(spec),
    '-p',
    promptFor(spec.promptFile),
  ],
  buildModelsCommand: () => [BINARY, 'models'],
  parseModels: (stdout) => parseModelLines(stdout),
  parseOutput,
};
