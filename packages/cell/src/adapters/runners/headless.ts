import {
  type ChildProcess,
  type SpawnOptions,
  spawn,
} from 'node:child_process';
import type { EventEmitter } from 'node:events';
import { closeSync, mkdirSync, openSync } from 'node:fs';
import { dirname } from 'node:path';
import type { ProcessPort } from '@repo/host/ports/process.port';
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
const SPAWN_FAILED_EXIT = 127;

interface HeadlessRun {
  exit: Promise<number>;
  stop: () => Promise<boolean>;
  pid: number | undefined;
}

type SpawnedChild = Pick<EventEmitter, 'once'> &
  Pick<ChildProcess, 'pid' | 'kill'>;

export type HeadlessDeps = {
  processes: Pick<ProcessPort, 'signalGroup'>;
  platform: NodeJS.Platform;
  spawnChild: (
    command: string,
    args: string[],
    options: SpawnOptions,
  ) => SpawnedChild;
  resolve?: BinaryResolver;
};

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
  let exited = false;
  const exit = new Promise<number>((resolve) => {
    const settle = (code: number): void => {
      exited = true;
      resolve(code);
    };
    child.once('error', () => settle(SPAWN_FAILED_EXIT));
    child.once('close', (code: number | null) => settle(code ?? -1));
  });
  const { pid } = child;
  const signalTree = (signal: 'SIGTERM' | 'SIGKILL'): void => {
    if (pid === undefined) return;
    if (onWindows) {
      processes.signalGroup(pid, signal);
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
    signalTree('SIGTERM');
    if (await exitWithin(KILL_AFTER_MS)) return true;
    signalTree('SIGKILL');
    return exitWithin(KILL_AFTER_MS);
  };
  return {
    exit,
    stop: async () => {
      if (!exited) return stopLeader();
      // The leader is gone, but a process it left in the background could still edit files.
      // On win32 an exited leader is not signalled: its pid may be reused.
      if (!onWindows) signalTree('SIGKILL');
      return true;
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
    // `abort` releases the run, so call it after `wait` too: on POSIX it sweeps leftover processes.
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
