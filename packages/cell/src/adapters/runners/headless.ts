import {
  type ChildProcess,
  type SpawnOptions,
  spawn,
} from 'node:child_process';
import type { EventEmitter } from 'node:events';
import { closeSync, mkdirSync, openSync } from 'node:fs';
import { dirname } from 'node:path';
import type { ProcessEntry, ProcessPort } from '@repo/host/ports/process.port';
import { createProcessAdapter } from '@repo/host/process/spawn';
import { childEnvOf } from '../process/child-env.ts';
import { type BinaryResolver, spawnTargetOf } from '../process/command.ts';
import type {
  RunHandle,
  RunnerPort,
  RunOutcome,
  RunSpec,
} from '../../ports/runner.port.ts';

const KILL_AFTER_MS = 5_000;
const DESCENDANT_SAMPLE_MS = 1_000;
const SPAWN_FAILED_EXIT = 127;

interface HeadlessRun {
  exit: Promise<number>;
  stop: () => Promise<boolean>;
  pid: number | undefined;
}

type SpawnedChild = Pick<EventEmitter, 'once'> &
  Pick<ChildProcess, 'pid' | 'kill'>;

export type HeadlessDeps = {
  processes: Pick<ProcessPort, 'processTable' | 'signalGroup'>;
  platform: NodeJS.Platform;
  spawnChild: (
    command: string,
    args: string[],
    options: SpawnOptions,
  ) => SpawnedChild;
  resolve?: BinaryResolver;
};

const descendantsOf = (table: ProcessEntry[], root: number): ProcessEntry[] => {
  const children = new Map<number, number[]>();
  for (const { pid, parentPid } of table) {
    children.set(parentPid, [...(children.get(parentPid) ?? []), pid]);
  }
  const found: ProcessEntry[] = [];
  const seen = new Set([root]);
  const pending = [root];
  for (
    let parent = pending.pop();
    parent !== undefined;
    parent = pending.pop()
  ) {
    for (const pid of children.get(parent) ?? []) {
      if (seen.has(pid)) continue;
      seen.add(pid);
      found.push({ pid, parentPid: parent });
      pending.push(pid);
    }
  }
  return found;
};

const parentPidsOf = (table: ProcessEntry[]): Map<number, number> =>
  new Map(table.map((entry) => [entry.pid, entry.parentPid] as const));

const spawnHeadless = (spec: RunSpec, deps: HeadlessDeps): HeadlessRun => {
  const { processes, platform, spawnChild } = deps;
  const onWindows = platform === 'win32';
  const target = spawnTargetOf(spec.command, spec.args, platform, deps.resolve);
  mkdirSync(dirname(spec.logPath), { recursive: true });
  const log = openSync(spec.logPath, 'a');
  // Own process group, so the signal reaches the agent's children too.
  const child = spawnChild(target.command, target.args, {
    cwd: spec.cwd,
    env: childEnvOf(spec.env),
    stdio: ['ignore', log, log],
    detached: !onWindows,
    windowsVerbatimArguments: target.verbatim,
  });
  closeSync(log);
  const { pid } = child;
  let exited = false;
  // Sampled while the leader lives: once an intermediate parent exits, a later walk cannot reach its children.
  const descendants = new Map<number, number>();
  let sampling: Promise<void> | undefined;
  const readDescendants = async (root: number): Promise<void> => {
    const table = await processes.processTable();
    if (table === null) return;
    for (const { pid: descendant, parentPid } of descendantsOf(table, root)) {
      descendants.set(descendant, parentPid);
    }
  };
  const sample = (): void => {
    if (pid === undefined || exited || sampling !== undefined) return;
    sampling = readDescendants(pid).finally(() => {
      sampling = undefined;
    });
  };
  const sampler = onWindows
    ? setInterval(sample, DESCENDANT_SAMPLE_MS)
    : undefined;
  const exit = new Promise<number>((resolve) => {
    const settle = (code: number): void => {
      exited = true;
      clearInterval(sampler);
      resolve(code);
    };
    child.once('error', () => settle(SPAWN_FAILED_EXIT));
    child.once('close', (code: number | null) => settle(code ?? -1));
  });
  const signalTree = async (signal: 'SIGTERM' | 'SIGKILL'): Promise<void> => {
    if (pid === undefined) return;
    if (onWindows) {
      await processes.signalGroup(pid, signal);
      return;
    }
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
  const stopLeader = async (): Promise<boolean> => {
    await signalTree('SIGTERM');
    if (await exitWithin(KILL_AFTER_MS)) return true;
    await signalTree('SIGKILL');
    return exitWithin(KILL_AFTER_MS);
  };
  const anyDescendantStillParented = (table: ProcessEntry[]): boolean => {
    const parents = parentPidsOf(table);
    return [...descendants].some(
      ([pid, parentPid]) => parents.get(pid) === parentPid,
    );
  };
  // The exited leader's pid may be reused, so a descendant is killed only while its recorded parent pid still matches.
  // The sweep is confirmed against a fresh table: taskkill can fail or return before the process is gone.
  const sweepDescendants = async (): Promise<boolean> => {
    await sampling;
    const table = await processes.processTable();
    if (table === null) return false;
    const parents = parentPidsOf(table);
    for (const [descendant, parentPid] of descendants) {
      if (parents.get(descendant) === parentPid) {
        await processes.signalGroup(descendant, 'SIGKILL');
      }
    }
    const remaining = await processes.processTable();
    if (remaining === null || anyDescendantStillParented(remaining)) {
      return false;
    }
    descendants.clear();
    return true;
  };
  return {
    exit,
    stop: async () => {
      if (!onWindows) {
        if (!exited) return stopLeader();
        // The leader is gone, but a process it left in the background could still edit files.
        await signalTree('SIGKILL');
        return true;
      }
      if (!exited && !(await stopLeader())) return false;
      return sweepDescendants();
    },
    pid,
  };
};

export const createHeadlessRunner = (
  deps: Partial<HeadlessDeps> = {},
): RunnerPort => {
  const adapter = createProcessAdapter();
  const resolved: HeadlessDeps = {
    processes: deps.processes ?? adapter,
    platform: deps.platform ?? process.platform,
    spawnChild: deps.spawnChild ?? spawn,
    resolve: deps.resolve,
  };
  const runs = new Map<string, HeadlessRun>();
  let started = 0;
  return {
    start: async (spec: RunSpec): Promise<RunHandle> => {
      started += 1;
      const id = `headless-${started}`;
      const run = spawnHeadless(spec, resolved);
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
