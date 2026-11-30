import { describe, expect, it } from 'vitest';
import type { ProcessResult } from '../ports/process.port.ts';
import { createProcessAdapter } from '../process/spawn.ts';

const OK = { exitCode: 0, stdout: '', stderr: '' };

type Call = { command: string; args: readonly string[] };

const recordingAdapter = (reply: ProcessResult) => {
  const calls: Call[] = [];
  const port = createProcessAdapter('win32', async (command, args) => {
    calls.push({ command, args });
    return reply;
  });
  return { port, calls };
};

describe('process adapter on Windows', () => {
  it('terminates the whole process tree on a graceful stop', () => {
    // Arrange
    const { port, calls } = recordingAdapter(OK);

    // Act
    port.signalGroup(42, 'SIGTERM');

    // Assert
    expect(calls).toEqual([
      { command: 'taskkill', args: ['/PID', '42', '/T'] },
    ]);
  });

  it('forces the whole process tree down on SIGKILL', () => {
    // Arrange
    const { port, calls } = recordingAdapter(OK);

    // Act
    port.signalGroup(42, 'SIGKILL');

    // Assert
    expect(calls).toEqual([
      { command: 'taskkill', args: ['/PID', '42', '/T', '/F'] },
    ]);
  });

  it('reports a live process as alive without a negative pid', () => {
    // Arrange
    const { port } = recordingAdapter(OK);

    // Act
    const alive = port.isGroupAlive(process.pid);

    // Assert
    expect(alive).toBe(true);
  });

  it('reads the command line of a process through PowerShell', async () => {
    // Arrange
    const { port, calls } = recordingAdapter({
      exitCode: 0,
      stdout: 'node.exe run.js\r\n',
      stderr: '',
    });

    // Act
    const command = await port.commandOf(42);

    // Assert
    expect(command).toBe('node.exe run.js');
    expect(calls).toEqual([
      {
        command: 'powershell.exe',
        args: expect.arrayContaining([
          expect.stringContaining('Win32_Process -Filter "ProcessId=42"'),
        ]),
      },
    ]);
  });

  it('returns null when no process has the pid', async () => {
    // Arrange
    const { port } = recordingAdapter({ exitCode: 0, stdout: '', stderr: '' });

    // Act
    const command = await port.commandOf(42);

    // Assert
    expect(command).toBeNull();
  });

  it('returns null when PowerShell cannot inspect the process', async () => {
    // Arrange
    const { port } = recordingAdapter({
      exitCode: 1,
      stdout: 'ignored',
      stderr: 'denied',
    });

    // Act
    const command = await port.commandOf(42);

    // Assert
    expect(command).toBeNull();
  });
});
