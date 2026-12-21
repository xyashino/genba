import { z } from 'zod';
import type { RunnerReport } from './runner.port.ts';
import { jsonLinesOf } from './json-lines.ts';
import { promptFor } from './runner.ts';
import type { CommandSpec, RunnerAdapter } from './runner.ts';

const BINARY = 'claude';
// Read mode keeps auto approval but denies file writes outright, so a judge cannot edit files.
const READ_DENIED_TOOLS = 'Write,Edit,MultiEdit,NotebookEdit';
const GUIDANCE = {
  write:
    'Write and edit files with your file-edit tool. Do not write files through shell heredocs, `python -c`, `sed -i`, or `tee`, and do not run `rm -rf`: automatic approval can block these and stall the run.',
  read: 'Your file-edit tools are disabled. Write only the required output files, using a shell heredoc.',
} as const;

const count = z.number().int().min(0);
const RESUME_RE = /claude\s+--resume(?:=|\s+)([A-Za-z0-9_-]+)/;
const SESSION_URL_RE = /https:\/\/claude\.ai\/code\/session_[A-Za-z0-9_-]+/;
const resultSchema = z.object({
  type: z.literal('result'),
  session_id: z.string().min(1).optional(),
  total_cost_usd: z.number().min(0).optional(),
  usage: z
    .object({
      input_tokens: count,
      output_tokens: count,
      cache_read_input_tokens: count.default(0),
      cache_creation_input_tokens: count.default(0),
    })
    .optional(),
});

const promptArg = ({ promptFile, permission }: CommandSpec): string =>
  `${promptFor(promptFile)} ${GUIDANCE[permission]}`;

const permissionArgs = ({
  permission,
}: Pick<CommandSpec, 'permission'>): string[] =>
  permission === 'read'
    ? ['--dangerously-skip-permissions', '--disallowedTools', READ_DENIED_TOOLS]
    : ['--dangerously-skip-permissions'];

const modelArgs = ({ model }: Pick<CommandSpec, 'model'>): string[] =>
  model === undefined ? [] : ['--model', model];

const parseOutput = (log: string): RunnerReport => {
  const report: RunnerReport = {};
  let sessionId: string | undefined;
  for (const line of jsonLinesOf(log).reverse()) {
    const result = resultSchema.safeParse(line);
    if (!result.success) continue;
    const { usage, total_cost_usd, session_id } = result.data;
    if (usage !== undefined) {
      report.usage = {
        inputTokens: usage.input_tokens,
        outputTokens: usage.output_tokens,
        cacheReadTokens: usage.cache_read_input_tokens,
        cacheWriteTokens: usage.cache_creation_input_tokens,
      };
    }
    if (total_cost_usd !== undefined) report.costUsd = total_cost_usd;
    if (session_id !== undefined) sessionId = session_id;
    break;
  }
  sessionId ??= RESUME_RE.exec(log)?.[1];
  const url = SESSION_URL_RE.exec(log)?.[0];
  if (sessionId !== undefined) {
    report.session = {
      id: sessionId,
      ...(url === undefined ? {} : { url }),
      command: `${BINARY} --resume ${sessionId}`,
    };
  }
  return report;
};

export const claudeRunner: RunnerAdapter = {
  name: BINARY,
  binary: BINARY,
  restrictsReadMode: true,
  authEnv: ['ANTHROPIC_*', 'CLAUDE_*'],
  // The prompt goes first: variadic `--disallowedTools` would swallow a trailing one.
  buildInteractiveCommand: (spec) => [
    BINARY,
    promptArg(spec),
    ...permissionArgs(spec),
    ...modelArgs(spec),
  ],
  buildInteractiveLaunch: (spec) => [
    BINARY,
    ...permissionArgs(spec),
    ...modelArgs(spec),
  ],
  buildHeadlessCommand: (spec) => [
    BINARY,
    '-p',
    promptArg(spec),
    ...permissionArgs(spec),
    '--output-format',
    'json',
    ...modelArgs(spec),
  ],
  parseOutput,
};
