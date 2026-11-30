import { describe, expect, it } from 'vitest';
import { spawnTargetOf } from '../adapters/process/command.ts';

const CMD_SHIM = 'C:\\Users\\dev\\AppData\\npm\\claude.cmd';
const CMD = process.env.ComSpec ?? 'cmd.exe';

describe('spawn target', () => {
  it('spawns the command as given on POSIX', () => {
    // Arrange
    const args = ['-p', 'hi there'];

    // Act
    const target = spawnTargetOf('claude', args, 'linux');

    // Assert
    expect(target).toEqual({
      command: 'claude',
      args: ['-p', 'hi there'],
      verbatim: false,
    });
  });

  it('spawns a Windows executable directly', () => {
    // Arrange
    const resolve = () => 'C:\\bin\\codex.exe';

    // Act
    const target = spawnTargetOf('codex', ['exec'], 'win32', resolve);

    // Assert
    expect(target).toEqual({
      command: 'C:\\bin\\codex.exe',
      args: ['exec'],
      verbatim: false,
    });
  });

  it('runs a .cmd shim through cmd.exe verbatim', () => {
    // Arrange
    const args = ['-p', 'read the "prompt"'];

    // Act
    const target = spawnTargetOf('claude', args, 'win32', () => CMD_SHIM);

    // Assert
    expect(target).toEqual({
      command: CMD,
      args: ['/d', '/s', '/c', expect.any(String)],
      verbatim: true,
    });
  });

  it('passes an argument made only of cmd metacharacters through', () => {
    // Arrange
    const args = ['-p', '& | ^ "'];

    // Act
    const spawnAttempt = () =>
      spawnTargetOf('claude', args, 'win32', () => CMD_SHIM);

    // Assert
    expect(spawnAttempt).not.toThrow();
    expect(spawnAttempt()).toMatchObject({ command: CMD, verbatim: true });
  });

  it('refuses a percent sign in a .cmd shim argument before spawning', () => {
    // Arrange
    const args = ['-p', 'cost 100%'];

    // Act
    const spawnAttempt = () =>
      spawnTargetOf('claude', args, 'win32', () => CMD_SHIM);

    // Assert
    expect(spawnAttempt).toThrow();
  });

  it('refuses a percent sign in the resolved shim path', () => {
    // Arrange
    const resolve = () => 'C:\\%APPDATA%\\claude.cmd';

    // Act
    const spawnAttempt = () =>
      spawnTargetOf('claude', ['-p', 'hi'], 'win32', resolve);

    // Assert
    expect(spawnAttempt).toThrow();
  });

  it('refuses a line feed in a .cmd shim argument before spawning', () => {
    // Arrange
    const args = ['-p', 'first\nsecond'];

    // Act
    const spawnAttempt = () =>
      spawnTargetOf('claude', args, 'win32', () => CMD_SHIM);

    // Assert
    expect(spawnAttempt).toThrow();
  });

  it('refuses a carriage return in a .cmd shim argument before spawning', () => {
    // Arrange
    const args = ['-p', 'first\rsecond'];

    // Act
    const spawnAttempt = () =>
      spawnTargetOf('claude', args, 'win32', () => CMD_SHIM);

    // Assert
    expect(spawnAttempt).toThrow();
  });

  it('refuses a line break in the resolved shim path before spawning', () => {
    // Arrange
    const resolve = () => 'C:\\npm\\claude\n.cmd';

    // Act
    const spawnAttempt = () =>
      spawnTargetOf('claude', ['-p', 'hi'], 'win32', resolve);

    // Assert
    expect(spawnAttempt).toThrow();
  });

  it('allows a line break for a plain Windows executable', () => {
    // Arrange
    const args = ['exec', 'first\nsecond'];

    // Act
    const target = spawnTargetOf(
      'codex',
      args,
      'win32',
      () => 'C:\\bin\\codex.exe',
    );

    // Assert
    expect(target.args).toEqual(['exec', 'first\nsecond']);
  });

  it('allows a percent sign for a plain Windows executable', () => {
    // Arrange
    const args = ['exec', '100%'];

    // Act
    const target = spawnTargetOf(
      'codex',
      args,
      'win32',
      () => 'C:\\bin\\codex.exe',
    );

    // Assert
    expect(target.args).toEqual(['exec', '100%']);
  });

  it('runs a .bat shim through cmd.exe too', () => {
    // Arrange
    const resolve = () => 'C:\\x\\run.BAT';

    // Act
    const target = spawnTargetOf('runner', [], 'win32', resolve);

    // Assert
    expect(target.command).toBe(CMD);
    expect(target.verbatim).toBe(true);
  });

  it('keeps the command when nothing on PATH resolves it', () => {
    // Arrange
    const resolve = () => null;

    // Act
    const target = spawnTargetOf('missing', ['x'], 'win32', resolve);

    // Assert
    expect(target).toEqual({
      command: 'missing',
      args: ['x'],
      verbatim: false,
    });
  });
});
