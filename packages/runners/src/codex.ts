import { z } from 'zod';
import type { RunnerReport } from './runner.port.ts';
import { jsonLinesOf } from './json-lines.ts';
import { promptFor } from './runner.ts';
import type { CommandSpec, RunnerAdapter } from './runner.ts';

const BINARY = 'codex';

const count = z.number().int().min(0);
const threadSchema = z.object({
  type: z.literal('thread.started'),
  thread_id: z.string().min(1),
});
const turnSchema = z.object({
  type: z.literal('turn.completed'),
  usage: z.object({
    input_tokens: count,
    cached_input_tokens: count.default(0),
    output_tokens: count,
  }),
});

// read-only also blocks loopback, so `genba operator` cannot reach Cell; repo edits stay open here and are caught by guardViolations + restoreWorktree
const READ_ARGS = [
  '--ask-for-approval',
  'never',
  'exec',
  '--sandbox',
  'workspace-write',
  '-c',
  'sandbox_workspace_write.network_access=true',
];
const WRITE_ARGS = ['exec', '--dangerously-bypass-approvals-and-sandbox'];
const INTERACTIVE_READ_ARGS = [
  '--ask-for-approval',
  'never',
  '--sandbox',
  'workspace-write',
  '-c',
  'sandbox_workspace_write.network_access=true',
];
const INTERACTIVE_WRITE_ARGS = ['--dangerously-bypass-approvals-and-sandbox'];

const sandboxArgs = ({ permission }: CommandSpec): string[] =>
  permission === 'read' ? READ_ARGS : WRITE_ARGS;

const interactiveSandboxArgs = ({
  permission,
}: Pick<CommandSpec, 'permission'>): string[] =>
  permission === 'read' ? INTERACTIVE_READ_ARGS : INTERACTIVE_WRITE_ARGS;

const modelArgs = ({ model }: Pick<CommandSpec, 'model'>): string[] =>
  model === undefined ? [] : ['-m', model];

const buildArgv = (spec: CommandSpec): string[] => [
  BINARY,
  ...sandboxArgs(spec),
  '--json',
  ...modelArgs(spec),
  promptFor(spec.promptFile),
];

const parseOutput = (log: string): RunnerReport => {
  const lines = jsonLinesOf(log);
  const report: RunnerReport = {};
  for (const line of lines) {
    const thread = threadSchema.safeParse(line);
    if (thread.success) {
      report.session = {
        id: thread.data.thread_id,
        command: `${BINARY} resume ${thread.data.thread_id}`,
      };
      break;
    }
  }
  const turns = lines.flatMap((line) => {
    const turn = turnSchema.safeParse(line);
    return turn.success ? [turn.data.usage] : [];
  });
  if (turns.length === 0) return report;
  const usage = {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
  };
  for (const turn of turns) {
    // Codex counts cached tokens inside input_tokens.
    usage.inputTokens += Math.max(
      turn.input_tokens - turn.cached_input_tokens,
      0,
    );
    usage.cacheReadTokens += turn.cached_input_tokens;
    usage.outputTokens += turn.output_tokens;
  }
  report.usage = usage;
  return report;
};

export const codexRunner: RunnerAdapter = {
  name: BINARY,
  binary: BINARY,
  restrictsReadMode: true,
  authEnv: ['OPENAI_*', 'CODEX_*'],
  buildInteractiveLaunch: (spec) => [
    BINARY,
    ...interactiveSandboxArgs(spec),
    ...modelArgs(spec),
  ],
  terminalProfile: { ready: 'quiet' },
  buildHeadlessCommand: buildArgv,
  parseOutput,
};
