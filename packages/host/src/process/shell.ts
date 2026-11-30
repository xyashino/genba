import { existsSync } from 'node:fs';
import { win32 } from 'node:path';

const POSIX_SHELL = 'sh';
const GIT_BASH_PATH = ['Git', 'bin', 'bash.exe'] as const;
// WSL's bash runs commands in a Linux root, so repo paths would not resolve.
const WSL_BASH = /\\Windows\\System32\\bash\.exe$/i;

export type ShellCommand = { command: string; args: string[] };

export type ShellHost = {
  platform: NodeJS.Platform;
  env: Readonly<Record<string, string | undefined>>;
  which: (binary: string) => string | null;
  exists: (path: string) => boolean;
};

const systemHost = (): ShellHost => ({
  platform: process.platform,
  env: process.env,
  which: (binary) => Bun.which(binary),
  exists: existsSync,
});

const gitBashOf = ({ env, which, exists }: ShellHost): string | undefined => {
  const onPath = which('bash.exe');
  if (onPath !== null && !WSL_BASH.test(onPath)) return onPath;
  return [env.ProgramFiles, env['ProgramFiles(x86)']]
    .filter((dir): dir is string => dir !== undefined)
    .map((dir) => win32.join(dir, ...GIT_BASH_PATH))
    .find((path) => exists(path));
};

/** Git Bash keeps POSIX `exec:` checks working on Windows; cmd.exe is the fallback. */
export const shellCommandOf = (
  command: string,
  host: ShellHost = systemHost(),
): ShellCommand => {
  if (host.platform !== 'win32') {
    return { command: POSIX_SHELL, args: ['-c', command] };
  }
  const bash = gitBashOf(host);
  if (bash !== undefined) return { command: bash, args: ['-c', command] };
  return {
    command: host.env.ComSpec ?? 'cmd.exe',
    args: ['/d', '/s', '/c', command],
  };
};
