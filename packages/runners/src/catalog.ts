import { spawn } from 'node:child_process';
import type {
  RunnerCatalogPort,
  RunnerMode,
  RuntimeInfo,
} from './runner.port.ts';
import { antigravityRunner } from './antigravity.ts';
import { childEnvOf } from './child-env.ts';
import { claudeRunner } from './claude.ts';
import { codexRunner } from './codex.ts';
import { copilotRunner } from './copilot.ts';
import { cursorRunner } from './cursor.ts';
import { opencodeRunner } from './opencode.ts';
import type { RunnerAdapter } from './runner.ts';

const ADAPTERS: readonly RunnerAdapter[] = [
  claudeRunner,
  codexRunner,
  cursorRunner,
  antigravityRunner,
  opencodeRunner,
  copilotRunner,
];
const PROBE_TIMEOUT_MS = 15_000;
const SPAWN_FAILED_EXIT = 127;
const PLAIN_SHELL_TOKEN_RE = /^[A-Za-z0-9_./:@=+-]+$/;

export type BinaryProbe = (binary: string) => Promise<boolean>;

export type CommandProbeResult = {
  exitCode: number;
  stdout: string;
  stderr: string;
};

export type CommandProbe = (
  command: string,
  args: readonly string[],
  env: Readonly<Record<string, string>>,
) => Promise<CommandProbeResult>;

const onPath: BinaryProbe = async (binary) => Bun.which(binary) !== null;

const runProbeCommand: CommandProbe = (command, args, env) =>
  new Promise((resolve) => {
    const child = spawn(command, args, {
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    let settled = false;
    const settle = (exitCode: number): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ exitCode, stdout, stderr });
    };
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      settle(SPAWN_FAILED_EXIT);
    }, PROBE_TIMEOUT_MS);
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk: string) => {
      stderr += chunk;
    });
    child.once('error', () => settle(SPAWN_FAILED_EXIT));
    child.once('close', (code) => settle(code ?? -1));
  });

const modesOf = (adapter: RunnerAdapter): readonly RunnerMode[] => {
  const modes: RunnerMode[] = [];
  if (adapter.buildHeadlessCommand !== undefined) modes.push('headless');
  if (adapter.buildInteractiveCommand !== undefined) modes.push('interactive');
  return modes;
};

const quoteShellArg = (token: string): string =>
  PLAIN_SHELL_TOKEN_RE.test(token)
    ? token
    : `'${token.replaceAll("'", "'\\''")}'`;

const formatShellCommand = (argv: readonly string[]): string =>
  argv.map(quoteShellArg).join(' ');

export const createRunnerCatalog = (
  binaryProbe: BinaryProbe = onPath,
  commandProbe: CommandProbe = runProbeCommand,
  adapters: readonly RunnerAdapter[] = ADAPTERS,
): RunnerCatalogPort => {
  const byName = new Map(adapters.map((adapter) => [adapter.name, adapter]));
  return {
    names: () => adapters.map((adapter) => adapter.name),
    isInstalled: async (name) => {
      const adapter = byName.get(name);
      return adapter !== undefined && (await binaryProbe(adapter.binary));
    },
    runtimes: async (): Promise<readonly RuntimeInfo[]> =>
      Promise.all(
        adapters.map(async (adapter) => ({
          name: adapter.name,
          binary: adapter.binary,
          installed: await binaryProbe(adapter.binary),
          restrictsReadMode: adapter.restrictsReadMode,
          modes: modesOf(adapter),
          supportsModels:
            adapter.buildModelsCommand !== undefined &&
            adapter.parseModels !== undefined,
        })),
      ),
    models: async (name) => {
      const adapter = byName.get(name);
      if (
        adapter === undefined ||
        adapter.buildModelsCommand === undefined ||
        adapter.parseModels === undefined
      ) {
        return { supported: false, models: [] };
      }
      if (!(await binaryProbe(adapter.binary))) {
        return { supported: true, models: [] };
      }
      const [command = '', ...args] = adapter.buildModelsCommand();
      const result = await commandProbe(
        command,
        args,
        childEnvOf({}, adapter.authEnv),
      );
      return {
        supported: true,
        models: result.exitCode === 0 ? adapter.parseModels(result.stdout) : [],
      };
    },
    supportsMode: (name, mode) => {
      const adapter = byName.get(name);
      if (adapter === undefined) return false;
      return mode === 'headless'
        ? adapter.buildHeadlessCommand !== undefined
        : adapter.buildInteractiveCommand !== undefined;
    },
    restrictsReadMode: (name) => byName.get(name)?.restrictsReadMode ?? false,
    authEnv: (name) => byName.get(name)?.authEnv ?? [],
    commandLine: (name, promptFile, options = {}) => {
      const adapter = byName.get(name);
      if (adapter === undefined) return undefined;
      const spec = {
        promptFile,
        model: options.model,
        permission: options.permission ?? 'write',
      };
      const argv =
        (options.headless ?? true)
          ? adapter.buildHeadlessCommand?.(spec)
          : (adapter.buildInteractiveCommand?.(spec) ??
            adapter.buildHeadlessCommand?.(spec));
      if (argv === undefined) return undefined;
      const [command = '', ...args] = argv;
      return { command, args };
    },
    interactiveLaunch: (name, options = {}) => {
      const adapter = byName.get(name);
      if (adapter?.buildInteractiveLaunch === undefined) return undefined;
      const argv = adapter.buildInteractiveLaunch({
        model: options.model,
        permission: options.permission ?? 'write',
      });
      const [command = '', ...args] = argv;
      return {
        command,
        args,
        shellCommand: formatShellCommand(argv),
        ...(adapter.terminalProfile === undefined
          ? {}
          : { terminal: adapter.terminalProfile }),
      };
    },
    parseOutput: (name, log) => {
      const adapter = byName.get(name);
      if (adapter === undefined) return undefined;
      return adapter.parseOutput?.(log) ?? {};
    },
  };
};
