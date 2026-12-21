import type {
  CommandOptions,
  InteractiveLaunchOptions,
  ModelInfo,
  RunnerReport,
  TerminalProfile,
} from './runner.port.ts';

const ANSI_RE = new RegExp(
  `${String.fromCharCode(27)}\\[[0-9;?]*[A-Za-z]`,
  'g',
);
const MODEL_LINE_RE = /^([A-Za-z0-9][^\s]*)(?:(?:\s{2,}|\t)(.+))?$/;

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
  /** argv for a prompt-less interactive launch, binary first */
  buildInteractiveLaunch?(spec: {
    model?: string;
    permission: NonNullable<InteractiveLaunchOptions['permission']>;
  }): string[];
  terminalProfile?: TerminalProfile;
  buildModelsCommand?(): string[];
  parseModels?(stdout: string): readonly ModelInfo[];
  parseOutput?(log: string): RunnerReport;
};

export const promptFor = (promptFile: string): string =>
  `Read ${promptFile} and follow the instructions in it.`;

export const parseModelLines = (
  stdout: string,
  withProvider = false,
): readonly ModelInfo[] => {
  const models: ModelInfo[] = [];
  for (const raw of stdout.split('\n')) {
    const clean = (raw.replace(ANSI_RE, '').split('\r').at(-1) ?? '').trim();
    const match = MODEL_LINE_RE.exec(clean);
    if (match === null) continue;
    const id = match[1];
    if (id === undefined) continue;
    const name = match[2]?.trim();
    const slash = withProvider ? id.indexOf('/') : -1;
    const provider = slash > 0 ? id.slice(0, slash) : undefined;
    models.push({
      id,
      ...(name === undefined || name.length === 0 ? {} : { name }),
      ...(provider === undefined ? {} : { provider }),
    });
  }
  return models;
};
