import type { CommandOptions, RunnerReport } from './runner.port.ts';

export type CommandSpec = CommandOptions & {
  /** the prompt file the agent is told to read, relative to the worktree */
  promptFile: string;
  permission: NonNullable<CommandOptions['permission']>;
};

/** One agent CLI. Runner-specific flags and quirks live only in its own file. */
export type RunnerAdapter = {
  name: string;
  binary: string;
  /** false when `read` builds the same argv as `write` */
  restrictsReadMode: boolean;
  /** parent variables this CLI authenticates with, by name or `PREFIX*` */
  authEnv: readonly string[];
  /** argv for a headless run, binary first */
  buildHeadlessCommand?(spec: CommandSpec): string[];
  /** argv for an interactive run, binary first */
  buildInteractiveCommand?(spec: CommandSpec): string[];
  parseOutput?(log: string): RunnerReport;
};

export const promptFor = (promptFile: string): string =>
  `Read ${promptFile} and follow the instructions in it.`;
