import { existsSync } from 'node:fs';
import { win32 } from 'node:path';

export type ShellCommand = {
  command: string;
  args: string[];
};

export type ShellResolverOptions = {
  platform?: NodeJS.Platform;
  which?: (bin: string) => string | null;
  exists?: (path: string) => boolean;
  env?: Readonly<Record<string, string | undefined>>;
};

const gitBashCandidates = (
  env: Readonly<Record<string, string | undefined>>,
): string[] => {
  const roots = [
    env['ProgramFiles'] ?? 'C:\\Program Files',
    env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)',
    ...(env['LocalAppData']
      ? [win32.join(env['LocalAppData'], 'Programs')]
      : []),
  ];
  return roots.flatMap((root) => [
    win32.join(root, 'Git', 'bin', 'bash.exe'),
    win32.join(root, 'Git', 'usr', 'bin', 'bash.exe'),
  ]);
};

export const shellCommandOf = (
  command: string,
  options: ShellResolverOptions = {},
): ShellCommand => {
  const platform = options.platform ?? process.platform;
  if (platform !== 'win32') {
    return { command: 'sh', args: ['-c', command] };
  }
  const which = options.which ?? ((bin) => Bun.which(bin));
  const exists = options.exists ?? existsSync;
  const env = options.env ?? process.env;
  const onPath = which('bash.exe');
  if (onPath !== null) {
    return { command: onPath, args: ['-c', command] };
  }
  const installed = gitBashCandidates(env).find((candidate) =>
    exists(candidate),
  );
  if (installed !== undefined) {
    return { command: installed, args: ['-c', command] };
  }
  return {
    command: env['ComSpec'] ?? 'cmd.exe',
    args: ['/d', '/s', '/c', command],
  };
};
