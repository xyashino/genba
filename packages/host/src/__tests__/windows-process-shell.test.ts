import { describe, expect, it } from 'vitest';
import { shellCommandOf } from '../process/shell.ts';
import {
  createProcessAdapter,
  listWindowsProcesses,
} from '../process/spawn.ts';
import type { CommandRunner } from '../process/spawn.ts';

type RecordedCall = {
  command: string;
  args: readonly string[];
};

const fakeRunner = (
  reply: (
    command: string,
    args: readonly string[],
  ) => { exitCode: number; stdout: string; stderr?: string },
): { run: CommandRunner; calls: RecordedCall[] } => {
  const calls: RecordedCall[] = [];
  const run: CommandRunner = async (command, args) => {
    calls.push({ command, args });
    const res = reply(command, args);
    return {
      exitCode: res.exitCode,
      stdout: res.stdout,
      stderr: res.stderr ?? '',
    };
  };
  return { run, calls };
};

describe('windows process adapter', () => {
  it('signals process trees with taskkill on win32 and returns outcome', async () => {
    const { run, calls } = fakeRunner((_cmd, args) => ({
      exitCode: args.includes('/F') ? 0 : 1,
      stdout: '',
    }));
    const port = createProcessAdapter({ platform: 'win32', runCommand: run });

    const termOk = await port.signalGroup(4321, 'SIGTERM');
    const killOk = await port.signalGroup(4321, 'SIGKILL');

    expect(termOk).toBe(false);
    expect(killOk).toBe(true);
    expect(calls).toEqual([
      { command: 'taskkill', args: ['/PID', '4321', '/T'] },
      { command: 'taskkill', args: ['/PID', '4321', '/T', '/F'] },
    ]);
  });

  it('checks the leader pid directly for isGroupAlive on win32', () => {
    const port = createProcessAdapter({ platform: 'win32' });

    expect(port.isGroupAlive(process.pid)).toBe(true);
  });

  it('queries Win32_Process via PowerShell for commandOf on win32', async () => {
    const { run, calls } = fakeRunner(() => ({
      exitCode: 0,
      stdout: '  "C:\\Program Files\\nodejs\\node.exe" app.js  \r\n',
    }));
    const port = createProcessAdapter({ platform: 'win32', runCommand: run });

    const command = await port.commandOf(5150);

    expect(command).toBe('"C:\\Program Files\\nodejs\\node.exe" app.js');
    expect(calls[0]?.command).toBe('powershell.exe');
    expect(calls[0]?.args.join(' ')).toContain('ProcessId=5150');
  });

  it('returns null from commandOf on win32 when process is missing or fails', async () => {
    const empty = createProcessAdapter({
      platform: 'win32',
      runCommand: fakeRunner(() => ({ exitCode: 0, stdout: '   ' })).run,
    });
    const failed = createProcessAdapter({
      platform: 'win32',
      runCommand: fakeRunner(() => ({ exitCode: 1, stdout: '' })).run,
    });

    expect(await empty.commandOf(9999)).toBeNull();
    expect(await failed.commandOf(9999)).toBeNull();
  });

  it('parses single and array Win32_Process entries from PowerShell', async () => {
    const single = await listWindowsProcesses(
      fakeRunner(() => ({
        exitCode: 0,
        stdout: '{"ProcessId":200,"ParentProcessId":100}',
      })).run,
    );
    const many = await listWindowsProcesses(
      fakeRunner(() => ({
        exitCode: 0,
        stdout:
          '[{"ProcessId":100,"ParentProcessId":1},{"ProcessId":200,"ParentProcessId":100}]',
      })).run,
    );
    const failed = await listWindowsProcesses(
      fakeRunner(() => ({ exitCode: 1, stdout: '' })).run,
    );

    expect(single).toEqual([{ pid: 200, parentPid: 100 }]);
    expect(many).toEqual([
      { pid: 100, parentPid: 1 },
      { pid: 200, parentPid: 100 },
    ]);
    expect(failed).toEqual([]);
  });
});

describe('cross-platform shell resolver', () => {
  it('uses sh -c on POSIX', () => {
    expect(shellCommandOf('bun test', { platform: 'linux' })).toEqual({
      command: 'sh',
      args: ['-c', 'bun test'],
    });
  });

  it('prefers bash.exe on PATH on win32', () => {
    const result = shellCommandOf('bun test', {
      platform: 'win32',
      which: (bin) =>
        bin === 'bash.exe' ? 'C:\\Tools\\Git\\bin\\bash.exe' : null,
      exists: () => false,
    });

    expect(result).toEqual({
      command: 'C:\\Tools\\Git\\bin\\bash.exe',
      args: ['-c', 'bun test'],
    });
  });

  it('falls back to standard Git for Windows install paths when bash.exe is not on PATH', () => {
    const result = shellCommandOf('bun test', {
      platform: 'win32',
      which: () => null,
      env: { ProgramFiles: 'D:\\Apps' },
      exists: (path) => path === 'D:\\Apps\\Git\\bin\\bash.exe',
    });

    expect(result).toEqual({
      command: 'D:\\Apps\\Git\\bin\\bash.exe',
      args: ['-c', 'bun test'],
    });
  });

  it('falls back to ComSpec or cmd.exe when Git Bash is absent on win32', () => {
    const withComSpec = shellCommandOf('bun test', {
      platform: 'win32',
      which: () => null,
      exists: () => false,
      env: { ComSpec: 'C:\\Windows\\System32\\cmd.exe' },
    });
    const withoutComSpec = shellCommandOf('bun test', {
      platform: 'win32',
      which: () => null,
      exists: () => false,
      env: {},
    });

    expect(withComSpec).toEqual({
      command: 'C:\\Windows\\System32\\cmd.exe',
      args: ['/d', '/s', '/c', 'bun test'],
    });
    expect(withoutComSpec).toEqual({
      command: 'cmd.exe',
      args: ['/d', '/s', '/c', 'bun test'],
    });
  });
});
