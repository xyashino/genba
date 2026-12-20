import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import type { ProcessPort } from '@repo/host/ports/process.port';
import type { RunHandle, RunnerPort, RunSpec } from './runner.port.ts';
import { childEnvOf } from './child-env.ts';
import type { PaneSpec } from './pane-exec.ts';

const HC = 'hc';
const POLL_MS = 200;
const PID_WAIT_MS = 10_000;
const KILL_AFTER_MS = 5_000;
const LOG_LINES = '500';
const LOST_EXIT = -1;
const MAX_NAME_LEN = 32;
const MAX_LABEL_LEN = 64;

export type HerdrCoreDeps = {
  process: ProcessPort;
  repoRoot: string;
  execCommand: readonly string[];
};

type CoreRun = {
  address: string;
  logPath: string;
  specPath: string;
  pidFile: string;
  exitFile: string;
  pid: number;
  aborted: boolean;
  screenSave?: Promise<void>;
  finishing?: Promise<void>;
};

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

const sanitizeName = (value: string, fallback: string): string => {
  const cleaned = value
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-_]+|[-_]+$/g, '')
    .slice(0, MAX_NAME_LEN)
    .replace(/[-_]+$/g, '');
  return cleaned.length > 0 ? cleaned : fallback;
};

const sanitizeLabel = (value: string): string =>
  value
    .replace(/[^A-Za-z0-9._:/-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX_LABEL_LEN);

const paneSpecOf = (
  spec: RunSpec,
  pidFile: string,
  exitFile: string,
): PaneSpec => ({
  cwd: spec.cwd,
  env: childEnvOf(spec.env, spec.inherit, process.env, spec.protectedPrefixes),
  command: spec.command,
  args: [...spec.args],
  pidFile,
  exitFile,
});

const cleanupFiles = (...paths: string[]): void => {
  for (const path of paths) rmSync(path, { force: true });
};

const numberIn = (file: string): number | undefined => {
  if (!existsSync(file)) return undefined;
  const value = Number.parseInt(readFileSync(file, 'utf8'), 10);
  return Number.isNaN(value) ? undefined : value;
};

const within = async <T>(
  read: () => T | undefined,
  limitMs: number,
): Promise<T | undefined> => {
  for (let waited = 0; ; waited += POLL_MS) {
    const value = read();
    if (value !== undefined || waited >= limitMs) return value;
    await sleep(POLL_MS);
  }
};

const parseJsonObject = (
  output: string,
): Record<string, unknown> | undefined => {
  if (output.trim().length === 0) return undefined;
  try {
    const parsed: unknown = JSON.parse(output);
    return typeof parsed === 'object' && parsed !== null
      ? (parsed as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
};

const isBlockedStatus = (value: unknown): boolean =>
  value === 'blocked' || value === 'exited' || value === 'dead';

const isSendAccepted = (stdout: string): boolean => {
  const parsed = parseJsonObject(stdout);
  if (parsed === undefined) return true;
  if (parsed['ok'] === false || parsed['sent'] === false) return false;
  if (parsed['blocked'] === true || parsed['error']) return false;
  return (
    !isBlockedStatus(parsed['status']) && !isBlockedStatus(parsed['state'])
  );
};

const isInterruptAccepted = (stdout: string): boolean => {
  const parsed = parseJsonObject(stdout);
  if (parsed === undefined) return true;
  if (parsed['ok'] === false || parsed['stopped'] === false) return false;
  if (parsed['error']) return false;
  return (
    !isBlockedStatus(parsed['status']) && !isBlockedStatus(parsed['state'])
  );
};

const parseAddress = (output: string): string => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(output);
  } catch {
    throw new Error('hc run returned invalid JSON');
  }
  if (typeof parsed !== 'object' || parsed === null) {
    throw new Error('hc run returned no address');
  }
  const address = (parsed as Record<string, unknown>)['address'];
  if (typeof address !== 'string' || address.length === 0) {
    throw new Error('hc run returned no address');
  }
  return address;
};

export const createHerdrCoreRunner = (deps: HerdrCoreDeps): RunnerPort => {
  const processes = deps.process;
  const runs = new Map<string, CoreRun>();
  let started = 0;
  let finished: string | undefined;

  const hc = async (args: string[]): Promise<string> => {
    const result = await processes.run(HC, args, deps.repoRoot);
    if (result.exitCode !== 0) {
      throw new Error(`hc ${args[0] ?? 'run'} failed: ${result.stderr.trim()}`);
    }
    return result.stdout;
  };

  const killTerminal = async (address: string): Promise<void> => {
    try {
      await processes.run(HC, ['kill', address], deps.repoRoot);
    } catch {
      // Best-effort: terminal may already be gone.
    }
  };

  const removeTerminal = async (address: string): Promise<void> => {
    try {
      await processes.run(HC, ['rm', address], deps.repoRoot);
    } catch {
      // Best-effort: failing to remove a finished terminal must not fail delivery.
    }
  };

  const saveScreen = (run: CoreRun, refresh = false): Promise<void> => {
    if (!refresh && run.screenSave !== undefined) return run.screenSave;
    const capture = (async () => {
      try {
        const screen = await processes.run(
          HC,
          ['read', '--lines', LOG_LINES, run.address],
          deps.repoRoot,
        );
        if (screen.exitCode === 0 && screen.stdout.trim().length > 0) {
          writeFileSync(run.logPath, screen.stdout);
        }
      } catch {
        // Best-effort: a closed or failing terminal must not reject wait or abort.
      }
    })();
    run.screenSave = capture;
    return capture;
  };

  const groupGone = async (pid: number): Promise<boolean> =>
    (await within(
      () => (processes.isGroupAlive(pid) ? undefined : true),
      KILL_AFTER_MS,
    )) ?? false;

  const stopGroup = async (pid: number): Promise<boolean> => {
    if (!processes.isGroupAlive(pid)) return true;
    processes.signalGroup(pid, 'SIGTERM');
    if (await groupGone(pid)) return true;
    processes.signalGroup(pid, 'SIGKILL');
    return groupGone(pid);
  };

  return {
    start: async (spec: RunSpec): Promise<RunHandle> => {
      if (spec.pane === undefined) {
        throw new Error('a herdr-core run needs a pane');
      }
      started += 1;
      const id = `hc-${started}`;
      const stepDir = dirname(spec.logPath);
      mkdirSync(stepDir, { recursive: true });
      const specPath = join(stepDir, `${id}-${process.pid}.json`);
      const exitFile = `${specPath}.exit`;
      const pidFile = `${specPath}.pid`;
      cleanupFiles(exitFile, pidFile);
      writeFileSync(
        specPath,
        JSON.stringify(paneSpecOf(spec, pidFile, exitFile)),
        { mode: 0o600 },
      );
      if (finished !== undefined) {
        const stale = finished;
        finished = undefined;
        await removeTerminal(stale);
      }
      const name = sanitizeName(spec.pane.tab, id);
      const workspace = sanitizeLabel(spec.pane.workspace);
      const tab = sanitizeLabel(spec.pane.tab);
      const args = [
        'run',
        '--bg',
        '--json',
        '--no-parent',
        '--no-notify',
        '--cwd',
        spec.cwd,
        '--name',
        name,
        '--label',
        'genba=true',
        '--label',
        `genba_tab=${tab}`,
        '--label',
        `genba_workspace=${workspace}`,
        '--label',
        `herdr.space=${workspace}`,
        '--label',
        `herdr.tab=${tab}`,
        '--',
        ...deps.execCommand,
        specPath,
      ];
      let address: string | undefined;
      let pid: number | undefined;
      try {
        address = parseAddress(await hc(args));
        pid = await within(() => numberIn(pidFile), PID_WAIT_MS);
        if (pid === undefined) {
          throw new Error('the hc terminal did not start the agent');
        }
      } catch (error) {
        if (address !== undefined) {
          await killTerminal(address);
          await removeTerminal(address);
        }
        cleanupFiles(specPath, pidFile, exitFile);
        throw error;
      }
      runs.set(id, {
        address,
        logPath: spec.logPath,
        specPath,
        pidFile,
        exitFile,
        pid,
        aborted: false,
      });
      return { id, pid, marker: specPath };
    },
    abort: async (handle) => {
      const run = runs.get(handle.id);
      if (run === undefined) return true;
      run.aborted = true;
      const wasAlive = processes.isGroupAlive(run.pid);
      let stopped = false;
      const finishing = (async () => {
        await killTerminal(run.address);
        stopped = await stopGroup(run.pid);
        await saveScreen(run, wasAlive);
      })();
      run.finishing = finishing;
      await finishing;
      if (stopped) {
        finished = run.address;
        cleanupFiles(run.specPath, run.pidFile, run.exitFile);
        runs.delete(handle.id);
      }
      return stopped;
    },
    wait: async (handle) => {
      const run = runs.get(handle.id);
      if (run === undefined) throw new Error(`unknown run ${handle.id}`);
      for (;;) {
        const gone = !processes.isAlive(run.pid);
        const code = numberIn(run.exitFile);
        if (code !== undefined) {
          if (run.finishing !== undefined) await run.finishing;
          await saveScreen(run);
          return { exitCode: code };
        }
        if (gone || run.aborted) {
          if (run.finishing !== undefined) await run.finishing;
          await saveScreen(run);
          return { exitCode: LOST_EXIT };
        }
        await sleep(POLL_MS);
      }
    },
    send: async (handle, text) => {
      const run = runs.get(handle.id);
      if (run === undefined || run.aborted || !processes.isAlive(run.pid)) {
        return false;
      }
      try {
        const result = await processes.run(
          HC,
          ['send', '--json', run.address, text],
          deps.repoRoot,
        );
        if (result.exitCode !== 0) return false;
        return isSendAccepted(result.stdout);
      } catch {
        return false;
      }
    },
    interrupt: async (handle) => {
      const run = runs.get(handle.id);
      if (run === undefined || run.aborted || !processes.isAlive(run.pid)) {
        return false;
      }
      try {
        const result = await processes.run(
          HC,
          ['interrupt', '--json', run.address],
          deps.repoRoot,
        );
        if (result.exitCode !== 0) return false;
        return isInterruptAccepted(result.stdout);
      } catch {
        return false;
      }
    },
    closeFinished: async () => {
      if (finished === undefined) return;
      const address = finished;
      finished = undefined;
      await removeTerminal(address);
    },
  };
};
