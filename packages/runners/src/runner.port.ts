export type AgentStatus = 'working' | 'idle' | 'done' | 'blocked' | 'error';

export type AgentStatusEvent = {
  status: AgentStatus;
  turn: number;
  msg?: string;
};

export type RunSpec = {
  command: string;
  args: readonly string[];
  cwd: string;
  env: Readonly<Record<string, string>>;
  /** parent variables the run may inherit, by name or `PREFIX*`, on top of the base list */
  inherit?: readonly string[];
  protectedPrefixes?: readonly string[];
  logPath: string;
  onStatus?: (event: AgentStatusEvent) => void;
  /** set for an interactive run the user can watch */
  pane?: {
    workspace: string;
    tab: string;
    logsCommand: string;
  };
};

export type RunHandle = {
  id: string;
  pid?: number;
  /** text in the pid's command line, when it is not the spec's command */
  marker?: string;
};

export type RunOutcome = {
  exitCode: number;
};

export type SendOptions = {
  ifStatus?: 'idle' | 'working';
};

export type RunnerPort = {
  start(spec: RunSpec): Promise<RunHandle>;
  /** Resolves once the run's processes are gone, including ones left behind after exit; false when they outlive the adapter's limit. */
  abort(handle: RunHandle): Promise<boolean>;
  wait(handle: RunHandle): Promise<RunOutcome>;
  send?(
    handle: RunHandle,
    text: string,
    options?: SendOptions,
  ): Promise<boolean>;
  interrupt?(handle: RunHandle): Promise<boolean>;
  closeFinished?(): Promise<void>;
};

export type CommandLine = {
  command: string;
  args: string[];
};

export type CommandOptions = {
  model?: string;
  permission?: 'read' | 'write';
  /** defaults to true */
  headless?: boolean;
};

export type InteractiveLaunchOptions = {
  model?: string;
  permission?: 'read' | 'write';
};

export type TerminalProfile = {
  ready?: 'quiet';
  submit?: string;
  stop?: string;
  pasteGapMs?: number;
};

export type InteractiveLaunchSpec = {
  command: string;
  args: readonly string[];
  shellCommand: string;
  terminal?: TerminalProfile;
};

export type TokenUsage = {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
};

export type SessionRef = {
  id: string;
  url?: string;
  command?: string;
};

export type RunnerReport = {
  usage?: TokenUsage;
  costUsd?: number;
  session?: SessionRef;
};

export type RunnerMode = 'headless' | 'interactive';

export type RuntimeInfo = {
  name: string;
  binary: string;
  installed: boolean;
  restrictsReadMode: boolean;
  modes: readonly RunnerMode[];
  supportsModels: boolean;
};

export type ModelInfo = {
  id: string;
  name?: string;
  provider?: string;
};

export type ModelsResult = {
  supported: boolean;
  models: readonly ModelInfo[];
};

export type ExecSpec = {
  runner: string;
  promptFile: string;
  cwd: string;
  model?: string;
  permission?: 'read' | 'write';
  mode?: RunnerMode;
  env?: Readonly<Record<string, string>>;
  inherit?: readonly string[];
  protectedPrefixes?: readonly string[];
  timeoutMs?: number;
  logPath?: string;
  pane?: RunSpec['pane'];
};

export type ExecResult = {
  exitCode: number;
  timedOut: boolean;
  report: RunnerReport;
  output: string;
  logPath?: string;
};

export type RunnerCatalogPort = {
  names(): readonly string[];
  isInstalled(name: string): Promise<boolean>;
  runtimes(): Promise<readonly RuntimeInfo[]>;
  models(name: string): Promise<ModelsResult>;
  supportsMode(name: string, mode: RunnerMode): boolean;
  /** false when `read` permission adds no restriction for this CLI */
  restrictsReadMode(name: string): boolean;
  /** parent variables the CLI needs to authenticate, by name or `PREFIX*` */
  authEnv(name: string): readonly string[];
  /**
   * Builds the command line for a runner.
   * Returns `undefined` if the runner is unknown or lacks the requested mode
   * (headless never falls back to interactive; interactive falls back to headless if available).
   */
  commandLine(
    name: string,
    promptFile: string,
    options?: CommandOptions,
  ): CommandLine | undefined;
  /**
   * Builds a prompt-less interactive launch spec and POSIX shell command.
   * Returns `undefined` if the runner is unknown or lacks `buildInteractiveLaunch`.
   */
  interactiveLaunch(
    name: string,
    options?: InteractiveLaunchOptions,
  ): InteractiveLaunchSpec | undefined;
  parseOutput(name: string, log: string): RunnerReport | undefined;
};
