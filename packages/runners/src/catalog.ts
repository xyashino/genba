import type { RunnerCatalogPort } from './runner.port.ts';
import { antigravityRunner } from './antigravity.ts';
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

export type BinaryProbe = (binary: string) => Promise<boolean>;

const onPath: BinaryProbe = async (binary) => Bun.which(binary) !== null;

export const createRunnerCatalog = (
  probe: BinaryProbe = onPath,
  adapters: readonly RunnerAdapter[] = ADAPTERS,
): RunnerCatalogPort => {
  const byName = new Map(adapters.map((adapter) => [adapter.name, adapter]));
  return {
    names: () => adapters.map((adapter) => adapter.name),
    isInstalled: async (name) => {
      const adapter = byName.get(name);
      return adapter !== undefined && (await probe(adapter.binary));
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
    parseOutput: (name, log) => {
      const adapter = byName.get(name);
      if (adapter === undefined) return undefined;
      return adapter.parseOutput?.(log) ?? {};
    },
  };
};
