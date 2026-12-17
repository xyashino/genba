import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { closeSync, mkdirSync, openSync } from 'node:fs';
import { dirname } from 'node:path';
import {
  createProcessAdapter,
  listWindowsProcesses,
} from '@repo/host/process/spawn';
import type { ProcessEntry } from '@repo/host/process/spawn';
import { childEnvOf } from '../process/child-env.ts';
import type {
  RunHandle,
  RunnerPort,
  RunOutcome,
  RunSpec,
} from '../../ports/runner.port.ts';

const KILL_AFTER_MS = 5_000;
const DESCENDANT_POLL_MS = 500;
const SPAWN_FAILED_EXIT = 127;
const CMD_SHIM = /\.(cmd|bat)$/i;

export type SpawnedChild = Pick<ChildProcess, 'pid' | 'once' | 'kill'>;

export type HeadlessDeps = {
  platform?: NodeJS.Platform;
  which?: (bin: string) => string | null;
  env?: Readonly<Record<string, string | undefined>>;
  listProcesses?: () => Promise<readonly ProcessEntry[]>;
  killTree?: (pid: number, force: boolean) => Promise<boolean>;
  spawnProcess?: (
    command: string,
    args: readonly string[],
    options: {
      cwd: string;
      env: NodeJS.ProcessEnv;
      stdio: ['ignore', number, number];
      detached: boolean;
      windowsVerbatimArguments: boolean;
    },
  ) => SpawnedChild;
};

type HeadlessRun = {
  exit: Promise<number>;
  stop: () => Promise<boolean>;
  pid: number | undefined;
};

type SpawnTarget = {
  command: string;
  args: string[];
  windowsVerbatimArguments: boolean;
};

const quoteCmdArg = (arg: string): string => {
  if (arg === '') return '""';
  // cmd.exe does not treat \" as an escaped quote; "" works for CommandLineToArgvW without breaking cmd parsing, and % must sit outside quotes with ^.
  const escaped = arg
    .replace(/(\\*)"/g, '$1$1""')
    .replace(/(\\+)$/, '$1$1')
    .replaceAll('%', '"^%"');
  return `"${escaped}"`;
};

const resolveSpawnTarget = (
  spec: RunSpec,
  isWindows: boolean,
  which: (bin: string) => string | null,
  env: Readonly<Record<string, string | undefined>>,
): SpawnTarget => {
  if (!isWindows) {
    return {
      command: spec.command,
      args: [...spec.args],
      windowsVerbatimArguments: false,
    };
  }
  const resolved = which(spec.command) ?? spec.command;
  if (!CMD_SHIM.test(resolved)) {
    return {
      command: resolved,
      args: [...spec.args],
      windowsVerbatimArguments: false,
    };
  }
  const cmdLine = [resolved, ...spec.args].map(quoteCmdArg).join(' ');
  return {
    command: env['ComSpec'] ?? 'cmd.exe',
    args: ['/d', '/s', '/c', `"${cmdLine}"`],
    windowsVerbatimArguments: true,
  };
};

const collectDescendants = (
  rootPid: number,
  table: readonly ProcessEntry[],
  recorded: Map<number, number>,
): void => {
  const childrenByParent = new Map<number, number[]>();
  for (const { pid, parentPid } of table) {
    const list = childrenByParent.get(parentPid);
    if (list !== undefined) list.push(pid);
    else childrenByParent.set(parentPid, [pid]);
  }
  const queue = [rootPid];
  while (queue.length > 0) {
    const parent = queue.shift();
    if (parent === undefined) continue;
    for (const child of childrenByParent.get(parent) ?? []) {
      if (!recorded.has(child)) {
        recorded.set(child, parent);
        queue.push(child);
      }
    }
  }
};

const defaultKillTree = (pid: number, force: boolean): Promise<boolean> =>
  createProcessAdapter({ platform: 'win32' }).signalGroup(
    pid,
    force ? 'SIGKILL' : 'SIGTERM',
  );

const defaultSpawnProcess: NonNullable<HeadlessDeps['spawnProcess']> = (
  command,
  args,
  options,
) => spawn(command, args, options);

const spawnHeadless = async (
  spec: RunSpec,
  deps: Required<HeadlessDeps>,
): Promise<HeadlessRun> => {
  const isWindows = deps.platform === 'win32';
  const target = resolveSpawnTarget(spec, isWindows, deps.which, deps.env);
  mkdirSync(dirname(spec.logPath), { recursive: true });
  const log = openSync(spec.logPath, 'a');
  // Own process group, so the signal reaches the agent's children too.
  const child = deps.spawnProcess(target.command, target.args, {
    cwd: spec.cwd,
    env: childEnvOf(spec.env, spec.inherit),
    stdio: ['ignore', log, log],
    detached: !isWindows,
    windowsVerbatimArguments: target.windowsVerbatimArguments,
  });
  closeSync(log);
  const recorded = new Map<number, number>();
  const { pid } = child;
  const recordDescendants = async (): Promise<void> => {
    if (!isWindows || pid === undefined) return;
    collectDescendants(pid, await deps.listProcesses(), recorded);
  };
  let exited = false;
  let pollTimer: ReturnType<typeof setInterval> | undefined;
  if (isWindows && pid !== undefined) {
    pollTimer = setInterval(() => {
      void recordDescendants();
    }, DESCENDANT_POLL_MS);
    pollTimer.unref();
  }
  const exit = new Promise<number>((resolve) => {
    const settle = (code: number): void => {
      exited = true;
      if (pollTimer !== undefined) clearInterval(pollTimer);
      resolve(code);
    };
    child.once('error', () => settle(SPAWN_FAILED_EXIT));
    child.once('close', (code) => settle(code ?? -1));
  });
  if (isWindows && pid !== undefined) {
    await recordDescendants();
  }
  const signalTree = (signal: NodeJS.Signals): void => {
    if (pid === undefined) return;
    try {
      process.kill(-pid, signal);
    } catch {
      child.kill(signal);
    }
  };
  const exitWithin = (ms: number): Promise<boolean> =>
    new Promise((resolve) => {
      const timer = setTimeout(() => resolve(false), ms);
      void exit.then(() => {
        clearTimeout(timer);
        resolve(true);
      });
    });
  return {
    exit,
    stop: async () => {
      if (pollTimer !== undefined) clearInterval(pollTimer);
      if (exited) {
        // The leader is gone, but a process it left in the background could still edit files.
        if (isWindows) {
          return sweepDescendants(recorded, deps.listProcesses, deps.killTree);
        }
        signalTree('SIGKILL');
        return true;
      }
      if (isWindows) {
        if (pid === undefined) return true;
        await recordDescendants();
        await deps.killTree(pid, false);
        if (!(await exitWithin(KILL_AFTER_MS))) {
          await recordDescendants();
          await deps.killTree(pid, true);
          if (!(await exitWithin(KILL_AFTER_MS))) return false;
        }
        return sweepDescendants(recorded, deps.listProcesses, deps.killTree);
      }
      signalTree('SIGTERM');
      if (await exitWithin(KILL_AFTER_MS)) return true;
      signalTree('SIGKILL');
      return exitWithin(KILL_AFTER_MS);
    },
    pid,
  };
};

export const sweepDescendants = async (
  recorded: ReadonlyMap<number, number>,
  listProcesses: () => Promise<readonly ProcessEntry[]>,
  killTree: (pid: number, force: boolean) => Promise<boolean>,
): Promise<boolean> => {
  if (recorded.size === 0) return true;
  for (const pid of recorded.keys()) {
    await killTree(pid, true);
  }
  const table = await listProcesses();
  const byPid = new Map(table.map((entry) => [entry.pid, entry.parentPid]));
  for (const [pid, parentPid] of recorded) {
    if (byPid.get(pid) === parentPid) return false;
  }
  return true;
};

export const createHeadlessRunner = (deps: HeadlessDeps = {}): RunnerPort => {
  const resolvedDeps: Required<HeadlessDeps> = {
    platform: deps.platform ?? process.platform,
    which: deps.which ?? ((bin) => Bun.which(bin)),
    env: deps.env ?? process.env,
    listProcesses: deps.listProcesses ?? (() => listWindowsProcesses()),
    killTree: deps.killTree ?? defaultKillTree,
    spawnProcess: deps.spawnProcess ?? defaultSpawnProcess,
  };
  const runs = new Map<string, HeadlessRun>();
  let started = 0;
  return {
    start: async (spec: RunSpec): Promise<RunHandle> => {
      started += 1;
      const id = `headless-${started}`;
      const run = await spawnHeadless(spec, resolvedDeps);
      runs.set(id, run);
      return { id, pid: run.pid };
    },
    // `abort` releases the run, so call it after `wait` too: it sweeps leftover processes.
    abort: async (handle) => {
      const run = runs.get(handle.id);
      if (run === undefined) return true;
      const stopped = await run.stop();
      if (stopped) runs.delete(handle.id);
      return stopped;
    },
    wait: async (handle): Promise<RunOutcome> => {
      const run = runs.get(handle.id);
      if (run === undefined) throw new Error(`unknown run ${handle.id}`);
      return { exitCode: await run.exit };
    },
  };
};
