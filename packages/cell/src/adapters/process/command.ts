const BATCH_FILE = /\.(cmd|bat)$/i;
const CMD_META = /([()\][%!^"`<>&|;, *?])/g;
const BATCH_UNSAFE = /[%\r\n]/;
const resolveOnPath: BinaryResolver = (binary) => Bun.which(binary);

export type SpawnTarget = {
  command: string;
  args: string[];
  /** Node must pass the command line as written: cmd.exe parses its own quotes. */
  verbatim: boolean;
};

export type BinaryResolver = (binary: string) => string | null;

// cmd.exe ignores backslash escapes, so every metacharacter is caret-escaped twice:
// once for cmd's own parse and once for the batch shim's `%*` re-parse.
const escapeForCmd = (arg: string): string => {
  const quoted = `"${arg.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\*)$/, '$1$1')}"`;
  return quoted.replace(CMD_META, '^$1').replace(CMD_META, '^$1');
};

/** npm installs CLIs as `.cmd` shims, which Node cannot spawn directly on Windows. */
export const spawnTargetOf = (
  command: string,
  args: readonly string[],
  platform: NodeJS.Platform = process.platform,
  resolve: BinaryResolver = resolveOnPath,
): SpawnTarget => {
  if (platform !== 'win32') {
    return { command, args: [...args], verbatim: false };
  }
  const resolved = resolve(command) ?? command;
  if (!BATCH_FILE.test(resolved)) {
    return { command: resolved, args: [...args], verbatim: false };
  }
  if ([resolved, ...args].some((value) => BATCH_UNSAFE.test(value))) {
    throw new Error(
      `Arguments and paths for ${resolved} with "%", a carriage return or a line feed are rejected: cmd.exe expands %NAME% and ends the command at a line break in .cmd/.bat shims. Remove them from the prompt or the paths.`,
    );
  }
  const line = `"${[resolved, ...args].map(escapeForCmd).join(' ')}"`;
  return {
    command: process.env.ComSpec ?? 'cmd.exe',
    args: ['/d', '/s', '/c', line],
    verbatim: true,
  };
};
