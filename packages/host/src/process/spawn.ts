import { spawn } from 'node:child_process';
import { closeSync, mkdirSync, openSync } from 'node:fs';
import { dirname } from 'node:path';
import type {
  DetachedSpec,
  ProcessPort,
  ProcessResult,
} from '../ports/process.port.ts';

const SPAWN_FAILED_EXIT = 127;
const PROBE_TIMEOUT_MS = 1_000;
const TASKKILL = 'taskkill';
const POWERSHELL = 'powershell.exe';

type CommandRunner = (
  command: string,
  args: readonly string[],
) => Promise<ProcessResult>;

const collect = (
  command: string,
  args: readonly string[],
  cwd: string,
  env: Readonly<Record<string, string>>,
): Promise<ProcessResult> =>
  new Promise((resolve) => {
    const child = spawn(command, args, {
      cwd,
      env: { ...process.env, ...env },
      windowsHide: true,
    });
    // A CLI that prompts must see EOF instead of hanging the caller.
    child.stdin.end();
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk: string) => {
      stderr += chunk;
    });
    child.on('error', (error) => {
      resolve({ exitCode: SPAWN_FAILED_EXIT, stdout, stderr: error.message });
    });
    child.on('close', (code) => {
      resolve({ exitCode: code ?? SPAWN_FAILED_EXIT, stdout, stderr });
    });
  });

const runInherited: CommandRunner = (command, args) =>
  collect(command, args, process.cwd(), {});

const isPermissionError = (error: unknown): boolean =>
  error instanceof Error && 'code' in error && error.code === 'EPERM';

const isRunning = (target: number): boolean => {
  try {
    process.kill(target, 0);
    return true;
  } catch (error) {
    return isPermissionError(error);
  }
};

const taskkillArgsOf = (
  pid: number,
  signal: 'SIGTERM' | 'SIGKILL',
): string[] => [
  '/PID',
  String(pid),
  '/T',
  ...(signal === 'SIGKILL' ? ['/F'] : []),
];

const commandLineArgsOf = (pid: number): string[] => [
  '-NoProfile',
  '-NonInteractive',
  '-Command',
  `(Get-CimInstance Win32_Process -Filter "ProcessId=${pid}").CommandLine`,
];

export const createProcessAdapter = (
  platform: NodeJS.Platform = process.platform,
  exec: CommandRunner = runInherited,
): ProcessPort => {
  const onWindows = platform === 'win32';
  return {
    run: collect,
    signalGroup: (pid, signal) => {
      if (onWindows) {
        void exec(TASKKILL, taskkillArgsOf(pid, signal));
        return;
      }
      try {
        process.kill(-pid, signal);
      } catch {
        return;
      }
    },
    isGroupAlive: (pid) => isRunning(onWindows ? pid : -pid),
    commandOf: async (pid) => {
      if (onWindows) {
        const result = await exec(POWERSHELL, commandLineArgsOf(pid));
        const command = result.stdout.trim();
        return result.exitCode === 0 && command !== '' ? command : null;
      }
      const result = await exec('ps', [
        '-ww',
        '-o',
        'command=',
        '-p',
        String(pid),
      ]);
      return result.exitCode === 0 ? result.stdout.trim() : null;
    },
    spawnDetached: async ({
      command,
      args,
      env,
      logPath,
      cwd,
    }: DetachedSpec) => {
      mkdirSync(dirname(logPath), { recursive: true });
      const logFd = openSync(logPath, 'a');
      const child = spawn(command, args, {
        cwd,
        detached: true,
        stdio: ['ignore', logFd, logFd],
        env: { ...process.env, ...env },
        windowsHide: true,
      });
      child.on('error', () => undefined);
      child.unref();
      closeSync(logFd);
      if (child.pid === undefined) {
        throw new Error('process did not start');
      }
      return child.pid;
    },
    isAlive: isRunning,
    parentPid: () => process.ppid,
    terminate: (pid) => {
      try {
        process.kill(pid, 'SIGTERM');
      } catch {
        return;
      }
    },
    forceKill: (pid) => {
      try {
        process.kill(pid, 'SIGKILL');
      } catch {
        return;
      }
    },
    probeUrl: async (url) => {
      try {
        const response = await fetch(url, {
          method: 'GET',
          signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
        });
        await response.body?.cancel();
        return true;
      } catch {
        return false;
      }
    },
  };
};
