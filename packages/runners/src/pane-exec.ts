import { spawn } from 'node:child_process';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { z } from 'zod';

const SPAWN_FAILED_EXIT = 127;
const SIGNAL_EXIT = -1;
export const CLEAR_SCREEN = '\x1b[2J\x1b[3J\x1b[H';

const paneSpecSchema = z.object({
  cwd: z.string().min(1),
  env: z.record(z.string(), z.string()),
  command: z.string().min(1),
  args: z.array(z.string()),
  pidFile: z.string().min(1),
  exitFile: z.string().min(1),
});

export type PaneSpec = z.infer<typeof paneSpecSchema>;

export type RunPaneSpecOptions = {
  isTTY?: boolean;
  write?: (chunk: string) => void;
};

const extractExitFile = (raw: unknown): string | undefined => {
  if (typeof raw !== 'object' || raw === null) return undefined;
  const candidate = (raw as Record<string, unknown>)['exitFile'];
  return typeof candidate === 'string' && candidate.length > 0
    ? candidate
    : undefined;
};

const writeExit = (exitFile: string | undefined, code: number): void => {
  if (exitFile === undefined) return;
  try {
    writeFileSync(exitFile, String(code));
  } catch {
    // Best-effort: parent may have already cleaned up on abort.
  }
};

const spawnChild = (spec: PaneSpec): Promise<number> =>
  new Promise((resolve) => {
    try {
      const child = spawn(spec.command, spec.args, {
        cwd: spec.cwd,
        env: spec.env,
        stdio: 'inherit',
      });
      child.once('error', () => resolve(SPAWN_FAILED_EXIT));
      child.once('close', (code) => resolve(code ?? SIGNAL_EXIT));
    } catch {
      resolve(SPAWN_FAILED_EXIT);
    }
  });

export const runPaneSpec = async (
  specPath: string,
  options: RunPaneSpecOptions = {},
): Promise<number> => {
  if (specPath.length === 0) return SPAWN_FAILED_EXIT;
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(specPath, 'utf8'));
  } catch {
    return SPAWN_FAILED_EXIT;
  } finally {
    // Unlink immediately so tokens in env do not remain on disk during the run.
    rmSync(specPath, { force: true });
  }
  const parsed = paneSpecSchema.safeParse(raw);
  if (!parsed.success) {
    writeExit(extractExitFile(raw), SPAWN_FAILED_EXIT);
    return SPAWN_FAILED_EXIT;
  }
  const spec = parsed.data;
  writeFileSync(spec.pidFile, String(process.pid));
  const isTTY = options.isTTY ?? Boolean(process.stdout.isTTY);
  if (isTTY) {
    const write = options.write ?? ((chunk) => process.stdout.write(chunk));
    write(CLEAR_SCREEN);
  }
  const code = await spawnChild(spec);
  writeExit(spec.exitFile, code);
  return code;
};
