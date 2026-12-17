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

export type CommandRunner = (
  command: string,
  args: readonly string[],
  cwd: string,
  env: Readonly<Record<string, string>>,
) => Promise<ProcessResult>;

export type ProcessEntry = {
  pid: number;
  parentPid: number;
};

export type ProcessAdapterOptions = {
  platform?: NodeJS.Platform;
  runCommand?: CommandRunner;
};

const collect: CommandRunner = (command, args, cwd, env) =>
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

const parseProcessTable = (stdout: string): ProcessEntry[] => {
  const trimmed = stdout.trim();
  if (trimmed === '') return [];
  try {
    const parsed: unknown = JSON.parse(trimmed);
    const rows = Array.isArray(parsed) ? parsed : [parsed];
    return rows.flatMap((row) => {
      if (
        typeof row === 'object' &&
        row !== null &&
        'ProcessId' in row &&
        'ParentProcessId' in row &&
        typeof row.ProcessId === 'number' &&
        typeof row.ParentProcessId === 'number'
      ) {
        return [{ pid: row.ProcessId, parentPid: row.ParentProcessId }];
      }
      return [];
    });
  } catch {
    return [];
  }
};

export const listWindowsProcesses = async (
  runCommand: CommandRunner = collect,
): Promise<readonly ProcessEntry[]> => {
  const result = await runCommand(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      'Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId | ConvertTo-Json -Compress',
    ],
    process.cwd(),
    {},
  );
  return result.exitCode === 0 ? parseProcessTable(result.stdout) : [];
};

export const createProcessAdapter = (
  options: ProcessAdapterOptions = {},
): ProcessPort => {
  const platform = options.platform ?? process.platform;
  const runCommand = options.runCommand ?? collect;
  const isWindows = platform === 'win32';
  return {
    run: (command, args, cwd, env = {}) => runCommand(command, args, cwd, env),
    signalGroup: async (pid, signal) => {
      if (isWindows) {
        const args = [
          '/PID',
          String(pid),
          '/T',
          ...(signal === 'SIGKILL' ? ['/F'] : []),
        ];
        const result = await runCommand('taskkill', args, process.cwd(), {});
        return result.exitCode === 0;
      }
      try {
        process.kill(-pid, signal);
        return true;
      } catch {
        return false;
      }
    },
    isGroupAlive: (pid) => isRunning(isWindows ? pid : -pid),
    commandOf: async (pid) => {
      if (!Number.isInteger(pid) || pid <= 0) return null;
      if (isWindows) {
        const result = await runCommand(
          'powershell.exe',
          [
            '-NoProfile',
            '-NonInteractive',
            '-Command',
            `(Get-CimInstance Win32_Process -Filter "ProcessId=${pid}").CommandLine`,
          ],
          process.cwd(),
          {},
        );
        if (result.exitCode !== 0) return null;
        const line = result.stdout.trim();
        return line === '' ? null : line;
      }
      const result = await runCommand(
        'ps',
        ['-ww', '-o', 'command=', '-p', String(pid)],
        process.cwd(),
        {},
      );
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
