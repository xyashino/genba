import { describe, expect, it } from 'vitest';
import { type ShellHost, shellCommandOf } from '../process/shell.ts';

const GIT_BASH = 'C:\\Program Files\\Git\\bin\\bash.exe';

const windowsHost = (overrides: Partial<ShellHost> = {}): ShellHost => ({
  platform: 'win32',
  env: { ProgramFiles: 'C:\\Program Files', ComSpec: 'C:\\Windows\\cmd.exe' },
  which: () => null,
  exists: (path) => path === GIT_BASH,
  ...overrides,
});

describe('shell command', () => {
  it('runs the command with sh on POSIX', () => {
    // Arrange
    const host = { ...windowsHost(), platform: 'linux' as const };

    // Act
    const shell = shellCommandOf('bun run test', host);

    // Assert
    expect(shell).toEqual({ command: 'sh', args: ['-c', 'bun run test'] });
  });

  it('prefers Git Bash found on PATH', () => {
    // Arrange
    const host = windowsHost({ which: () => 'D:\\tools\\Git\\bin\\bash.exe' });

    // Act
    const shell = shellCommandOf('bun run test', host);

    // Assert
    expect(shell).toEqual({
      command: 'D:\\tools\\Git\\bin\\bash.exe',
      args: ['-c', 'bun run test'],
    });
  });

  it('falls back to the standard Git for Windows install', () => {
    // Arrange
    const host = windowsHost();

    // Act
    const shell = shellCommandOf('bun run test', host);

    // Assert
    expect(shell).toEqual({ command: GIT_BASH, args: ['-c', 'bun run test'] });
  });

  it('skips the WSL bash on PATH', () => {
    // Arrange
    const host = windowsHost({
      which: () => 'C:\\Windows\\System32\\bash.exe',
    });

    // Act
    const shell = shellCommandOf('bun run test', host);

    // Assert
    expect(shell).toEqual({ command: GIT_BASH, args: ['-c', 'bun run test'] });
  });

  it('uses cmd.exe when no bash is installed', () => {
    // Arrange
    const host = windowsHost({ exists: () => false });

    // Act
    const shell = shellCommandOf('bun run test', host);

    // Assert
    expect(shell).toEqual({
      command: 'C:\\Windows\\cmd.exe',
      args: ['/d', '/s', '/c', 'bun run test'],
    });
  });

  it('defaults to cmd.exe when ComSpec is unset', () => {
    // Arrange
    const host = windowsHost({ env: {}, exists: () => false });

    // Act
    const shell = shellCommandOf('bun run test', host);

    // Assert
    expect(shell.command).toBe('cmd.exe');
  });
});
