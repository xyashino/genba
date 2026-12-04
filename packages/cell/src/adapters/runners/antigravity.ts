import { z } from 'zod';
import type { RunnerQuota } from '@repo/contracts/jobs.contract';
import type { RunnerReport } from '../../ports/runner.port.ts';
import { jsonLinesOf } from './json-lines.ts';
import { runProbe } from './probe.ts';
import { promptFor } from './runner.ts';
import type { CommandSpec, RunnerAdapter } from './runner.ts';

const BINARY = 'agy';
const NAME = 'antigravity';
const USAGE_ARGS = ['usage', '--json'];
const CONVERSATION_RE = /agy\s+--conversation(?:=|\s+)([A-Za-z0-9_-]+)/;
const count = z.number().int().min(0);
const bucketSchema = z.object({
  remaining_fraction: z.number().min(0).max(1),
  reset_time: z.string().nullable().optional(),
});
const usageReportSchema = z.object({
  status: z.literal('SUCCESS'),
  command: z.object({
    data: z.object({
      groups: z.array(z.object({ buckets: z.array(bucketSchema) })),
    }),
  }),
});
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

const modelArgs = ({ model }: CommandSpec): string[] =>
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

// The tightest bucket decides: a runner that serves several model groups is limited by its most used one.
const quotaOf = (output: string | null): RunnerQuota | null => {
  if (output === null) return null;
  const buckets = jsonLinesOf(output).flatMap((line) => {
    const parsed = usageReportSchema.safeParse(line);
    return parsed.success
      ? parsed.data.command.data.groups.flatMap((group) => group.buckets)
      : [];
  });
  if (buckets.length === 0) return null;
  const tightest = buckets.reduce((min, bucket) =>
    bucket.remaining_fraction < min.remaining_fraction ? bucket : min,
  );
  return {
    runner: NAME,
    remainingPct: Math.floor(tightest.remaining_fraction * 100),
    resetsAt: tightest.reset_time ?? null,
  };
};

export const antigravityRunner: RunnerAdapter = {
  name: NAME,
  binary: BINARY,
  restrictsReadMode: false,
  probeQuota: async () => quotaOf(await runProbe(BINARY, USAGE_ARGS)),
  buildCommand: (spec) => [
    BINARY,
    '--mode',
    'auto',
    '--dangerously-skip-permissions',
    ...modelArgs(spec),
    '-i',
    promptFor(spec.promptFile),
  ],
  buildHeadlessCommand: (spec) => [
    BINARY,
    '--mode',
    'auto',
    '--dangerously-skip-permissions',
    '--output-format',
    'json',
    ...modelArgs(spec),
    '-p',
    promptFor(spec.promptFile),
  ],
  parseOutput,
};
