import { z } from 'zod';
import type { RunnerReport } from './runner.port.ts';
import { jsonLinesOf } from './json-lines.ts';
import { parseModelLines, promptFor } from './runner.ts';
import type { CommandSpec, RunnerAdapter } from './runner.ts';

const BINARY = 'opencode';
const SHARE_URL_RE = /https:\/\/opncd\.ai\/s\/[A-Za-z0-9_-]+/;
const count = z.number().int().min(0);
const eventSchema = z.object({
  sessionID: z.string().min(1).optional(),
  session_id: z.string().min(1).optional(),
  part: z
    .object({
      cost: z.number().min(0).optional(),
      tokens: z
        .object({
          input: count,
          output: count,
          cache: z
            .object({
              read: count.default(0),
              write: count.default(0),
            })
            .optional(),
        })
        .optional(),
    })
    .optional(),
});

const agentArgs = ({
  permission,
}: Pick<CommandSpec, 'permission'>): string[] =>
  permission === 'read' ? ['--agent', 'plan'] : [];

const modelArgs = ({ model }: Pick<CommandSpec, 'model'>): string[] =>
  model === undefined ? [] : ['-m', model];

const buildArgv = (spec: CommandSpec): string[] => [
  BINARY,
  'run',
  ...agentArgs(spec),
  ...modelArgs(spec),
  promptFor(spec.promptFile),
];

const parseOutput = (log: string): RunnerReport => {
  const report: RunnerReport = {};
  let sessionId: string | undefined;
  let hasUsage = false;
  let hasCost = false;
  let costUsd = 0;
  const usage = {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
  };
  for (const line of jsonLinesOf(log)) {
    const parsed = eventSchema.safeParse(line);
    if (!parsed.success) continue;
    const { sessionID, session_id, part } = parsed.data;
    sessionId ??= sessionID ?? session_id;
    if (part?.tokens !== undefined) {
      hasUsage = true;
      usage.inputTokens += part.tokens.input;
      usage.outputTokens += part.tokens.output;
      usage.cacheReadTokens += part.tokens.cache?.read ?? 0;
      usage.cacheWriteTokens += part.tokens.cache?.write ?? 0;
    }
    if (part?.cost !== undefined) {
      hasCost = true;
      costUsd += part.cost;
    }
  }
  const url = SHARE_URL_RE.exec(log)?.[0];
  if (sessionId !== undefined) {
    report.session = {
      id: sessionId,
      ...(url === undefined ? {} : { url }),
      command: `${BINARY} -s ${sessionId}`,
    };
  }
  if (hasUsage) report.usage = usage;
  if (hasCost) report.costUsd = costUsd;
  return report;
};

export const opencodeRunner: RunnerAdapter = {
  name: BINARY,
  binary: BINARY,
  // `--agent plan` denies edits, but the model refused its own shell write of the output file in plan mode, so read roles cannot finish
  restrictsReadMode: false,
  authEnv: [
    'OPENCODE_*',
    'ANTHROPIC_*',
    'OPENAI_*',
    'GOOGLE_*',
    'OPENROUTER_*',
  ],
  buildInteractiveLaunch: (spec) => [
    BINARY,
    ...agentArgs(spec),
    ...modelArgs(spec),
  ],
  terminalProfile: { ready: 'quiet' },
  buildHeadlessCommand: buildArgv,
  buildModelsCommand: () => [BINARY, 'models'],
  parseModels: (stdout) => parseModelLines(stdout, true),
  parseOutput,
};
