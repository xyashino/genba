import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ProcessPort, ProcessResult } from '@repo/host/ports/process.port';

export type Call = { command: string; args: string[]; cwd: string };

const unused = (): never => {
  throw new Error('not used by forge tests');
};

const roots: string[] = [];

export const ok = (stdout = ''): ProcessResult => ({
  exitCode: 0,
  stdout,
  stderr: '',
});

export const failed = (stderr: string): ProcessResult => ({
  exitCode: 1,
  stdout: '',
  stderr,
});

export const scriptedProcess = (
  respond: (call: Call) => ProcessResult,
): { port: ProcessPort; calls: Call[] } => {
  const calls: Call[] = [];
  const port: ProcessPort = {
    run: async (command, args, cwd) => {
      const call = { command, args: [...args], cwd };
      calls.push(call);
      return respond(call);
    },
    spawnDetached: unused,
    isAlive: unused,
    parentPid: unused,
    terminate: unused,
    forceKill: unused,
    signalGroup: unused,
    isGroupAlive: unused,
    commandOf: unused,
    probeUrl: unused,
  };
  return { port, calls };
};

export const tempDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'forge-test-'));
  roots.push(dir);
  return dir;
};

export const removeTempDirs = (): void => {
  for (const dir of roots.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
};

export const argValue = (
  args: readonly string[],
  flag: string,
): string | undefined => {
  const at = args.indexOf(flag);
  return at === -1 ? undefined : args[at + 1];
};

export const rawField = (
  args: readonly string[],
  key: string,
): string | undefined =>
  args.find((arg) => arg.startsWith(`${key}=`))?.slice(key.length + 1);
