import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import type { WorkspacePort } from '@repo/host/ports/workspace.port';
import type { ProcessPort } from '@repo/host/ports/process.port';
import type { RunHandle, RunnerPort, RunSpec } from './runner.port.ts';
import { childEnvOf } from './child-env.ts';
import type { PaneSpec } from './pane-exec.ts';

const HERDR = 'herdr';
const POLL_MS = 200;
const PID_WAIT_MS = 10_000;
const KILL_AFTER_MS = 5_000;
const LOG_LINES = '500';
const LOST_EXIT = -1;
const TAB_ID = /"tab_id"\s*:\s*"([^"]+)"/;
const PANE_ID = /"pane_id"\s*:\s*"([^"]+)"/;
const PLAIN_ARG = /^[A-Za-z0-9_./:=-]+$/;
const WIN_PLAIN_ARG = /^[A-Za-z0-9_./:\\=-]+$/;

export type HerdrDeps = {
  process: ProcessPort;
  workspaces: WorkspacePort;
  repoRoot: string;
  execCommand: readonly string[];
};

type PaneRun = {
  cwd: string;
  tabId: string;
  paneId: string;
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

const winQuote = (value: string): string => {
  const escaped = value.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1');
  return `"${escaped}"`;
};

const shellQuote = (
  value: string,
  platform: NodeJS.Platform = process.platform,
): string => {
  if (platform === 'win32') {
    return WIN_PLAIN_ARG.test(value) ? value : winQuote(value);
  }
  return PLAIN_ARG.test(value) ? value : `'${value.replaceAll("'", `'\\''`)}'`;
};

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

export const createHerdrRunner = (deps: HerdrDeps): RunnerPort => {
  const processes = deps.process;
  const runs = new Map<string, PaneRun>();
  let started = 0;
  // The last finished tab stays readable until the next agent starts.
  let finished: string | undefined;

  const herdr = async (args: string[]): Promise<string> => {
    const result = await processes.run(HERDR, args, deps.repoRoot);
    if (result.exitCode !== 0) {
      throw new Error(
        `herdr ${args.slice(0, 2).join(' ')} failed: ${result.stderr.trim()}`,
      );
    }
    return result.stdout;
  };

  const matched = (pattern: RegExp, output: string, what: string): string => {
    const id = pattern.exec(output)?.[1];
    if (id === undefined) throw new Error(`herdr returned no ${what}`);
    return id;
  };

  const openTab = async (
    { workspace, tab, logsCommand }: NonNullable<RunSpec['pane']>,
    cwd: string,
  ): Promise<{ tabId: string; paneId: string }> => {
    const workspaceId = await deps.workspaces.ensure(workspace, logsCommand);
    const created = await herdr([
      'tab',
      'create',
      '--workspace',
      workspaceId,
      '--cwd',
      cwd,
      '--label',
      tab,
      '--no-focus',
    ]);
    return {
      tabId: matched(TAB_ID, created, 'tab_id'),
      paneId: matched(PANE_ID, created, 'pane_id'),
    };
  };

  const closeTab = async (tabId: string): Promise<void> => {
    await processes.run(HERDR, ['tab', 'close', tabId], deps.repoRoot);
  };

  // The screen is the only record of an interactive run; keep it for retries and the mechanic.
  const saveScreen = (run: PaneRun, refresh = false): Promise<void> => {
    if (!refresh && run.screenSave !== undefined) return run.screenSave;
    const capture = (async () => {
      try {
        const screen = await processes.run(
          HERDR,
          [
            'pane',
            'read',
            run.paneId,
            '--lines',
            LOG_LINES,
            '--format',
            'text',
          ],
          deps.repoRoot,
        );
        if (screen.exitCode === 0 && screen.stdout.trim().length > 0) {
          writeFileSync(run.logPath, screen.stdout);
        }
      } catch {
        // Best-effort: a closed or failing pane must not reject wait or abort.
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

  // Closing a tab does not promise the agent ends, so its process group is signalled.
  const stopGroup = async (pid: number): Promise<boolean> => {
    if (!processes.isGroupAlive(pid)) return true;
    processes.signalGroup(pid, 'SIGTERM');
    if (await groupGone(pid)) return true;
    processes.signalGroup(pid, 'SIGKILL');
    return groupGone(pid);
  };

  return {
    start: async (spec: RunSpec): Promise<RunHandle> => {
      if (spec.pane === undefined) throw new Error('a herdr run needs a pane');
      started += 1;
      const id = `herdr-${started}`;
      const stepDir = dirname(spec.logPath);
      mkdirSync(stepDir, { recursive: true });
      const specPath = join(stepDir, `${id}-${process.pid}.json`);
      const exitFile = `${specPath}.exit`;
      const pidFile = `${specPath}.pid`;
      cleanupFiles(exitFile, pidFile);
      // Holds the operator token: private, and unlinked by __exec before spawning the child.
      writeFileSync(
        specPath,
        JSON.stringify(paneSpecOf(spec, pidFile, exitFile)),
        { mode: 0o600 },
      );
      const { tabId, paneId } = await openTab(spec.pane, spec.cwd);
      if (finished !== undefined) await closeTab(finished);
      finished = undefined;
      const commandLine = [...deps.execCommand, specPath]
        .map((part) => shellQuote(part))
        .join(' ');
      let pid: number | undefined;
      try {
        await herdr(['pane', 'run', paneId, commandLine]);
        pid = await within(() => numberIn(pidFile), PID_WAIT_MS);
        if (pid === undefined) {
          throw new Error('the herdr pane did not start the agent');
        }
      } catch (error) {
        await closeTab(tabId);
        cleanupFiles(specPath, pidFile, exitFile);
        throw error;
      }
      runs.set(id, {
        cwd: spec.cwd,
        tabId,
        paneId,
        logPath: spec.logPath,
        specPath,
        pidFile,
        exitFile,
        pid,
        aborted: false,
      });
      // The spec path is what a restarted daemon finds in the process list.
      return { id, pid, marker: specPath };
    },
    abort: async (handle) => {
      const run = runs.get(handle.id);
      if (run === undefined) return true;
      run.aborted = true;
      const wasAlive = processes.isGroupAlive(run.pid);
      let stopped = false;
      const finishing = (async () => {
        stopped = await stopGroup(run.pid);
        await saveScreen(run, wasAlive);
      })();
      run.finishing = finishing;
      await finishing;
      if (stopped) {
        finished = run.tabId;
        cleanupFiles(run.specPath, run.pidFile, run.exitFile);
        runs.delete(handle.id);
      }
      return stopped;
    },
    wait: async (handle) => {
      const run = runs.get(handle.id);
      if (run === undefined) throw new Error(`unknown run ${handle.id}`);
      for (;;) {
        // A closed tab kills the launcher before it can write an exit code.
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
    closeFinished: async () => {
      if (finished === undefined) return;
      const tabId = finished;
      finished = undefined;
      try {
        await closeTab(tabId);
      } catch {
        // Best-effort: failing to close the finished tab must not fail delivery.
      }
    },
  };
};
