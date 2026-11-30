export type ProcessResult = {
  exitCode: number;
  stdout: string;
  stderr: string;
};

export type DetachedSpec = {
  command: string;
  args: readonly string[];
  env: Readonly<Record<string, string>>;
  logPath: string;
  cwd?: string;
};

export type ProcessEntry = { pid: number; parentPid: number };

export type ProcessPort = {
  run(
    command: string,
    args: readonly string[],
    cwd: string,
    env?: Readonly<Record<string, string>>,
  ): Promise<ProcessResult>;
  spawnDetached(spec: DetachedSpec): Promise<number>;
  isAlive(pid: number): boolean;
  parentPid(): number;
  terminate(pid: number): void;
  forceKill(pid: number): void;
  /** signals the whole process group led by `pid`; resolves false when the signal was not delivered */
  signalGroup(pid: number, signal: 'SIGTERM' | 'SIGKILL'): Promise<boolean>;
  isGroupAlive(pid: number): boolean;
  /** the command line of a live process, else null; used to detect pid reuse */
  commandOf(pid: number): Promise<string | null>;
  /** every process with its parent pid; null when unreadable or off Windows */
  processTable(): Promise<ProcessEntry[] | null>;
  probeUrl(url: string): Promise<boolean>;
};
