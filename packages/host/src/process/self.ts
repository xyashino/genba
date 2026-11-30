// Bun mounts a compiled binary's own sources under a virtual root: `/$bunfs/` on POSIX, `B:/~BUN/` on Windows.
const COMPILED_ROOTS = [/^\/\$bunfs\//, /^[A-Za-z]:[/\\]~BUN[/\\]/i];

export const isCompiledEntry = (mainPath: string): boolean =>
  COMPILED_ROOTS.some((root) => root.test(mainPath));

/** The argv prefix that starts this same genba again, compiled or from source. */
export const selfCommand = (): string[] =>
  isCompiledEntry(Bun.main) ? [process.execPath] : [process.execPath, Bun.main];
