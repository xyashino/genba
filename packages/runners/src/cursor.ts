import { z } from 'zod';
import type { RunnerReport } from './runner.port.ts';
import { jsonLinesOf } from './json-lines.ts';
import { promptFor } from './runner.ts';
import type { CommandSpec, RunnerAdapter } from './runner.ts';

const BINARY = 'cursor-agent';
const resultSchema = z.object({
  type: z.literal('result'),
  session_id: z.string().min(1).optional(),
  total_cost_usd: z.number().min(0).optional(),
});

// Every run approves tool calls unattended; read mode also plans without edits.
const modeArgs = ({ permission }: Pick<CommandSpec, 'permission'>): string[] =>
  permission === 'read' ? ['--mode', 'plan', '--force'] : ['--force'];

const modelArgs = ({ model }: Pick<CommandSpec, 'model'>): string[] =>
  model === undefined ? [] : ['--model', model];

const buildArgv = (spec: CommandSpec): string[] => [
  BINARY,
  '-p',
  ...modeArgs(spec),
  '--trust',
  '--approve-mcps',
  '--output-format',
  'json',
  ...modelArgs(spec),
  promptFor(spec.promptFile),
];

const parseOutput = (log: string): RunnerReport => {
  const report: RunnerReport = {};
  for (const line of jsonLinesOf(log).reverse()) {
    const parsed = resultSchema.safeParse(line);
    if (!parsed.success) continue;
    if (parsed.data.session_id !== undefined) {
      report.session = {
        id: parsed.data.session_id,
        command: `${BINARY} --resume ${parsed.data.session_id}`,
      };
    }
    if (parsed.data.total_cost_usd !== undefined) {
      report.costUsd = parsed.data.total_cost_usd;
    }
    break;
  }
  return report;
};

export const cursorRunner: RunnerAdapter = {
  name: 'cursor',
  binary: BINARY,
  restrictsReadMode: true,
  authEnv: ['CURSOR_*'],
  buildInteractiveLaunch: (spec) => [
    BINARY,
    ...modeArgs(spec),
    '--trust',
    '--approve-mcps',
    ...modelArgs(spec),
  ],
  terminalProfile: { ready: 'quiet' },
  buildHeadlessCommand: buildArgv,
  parseOutput,
};
