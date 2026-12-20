import { join } from 'node:path';
import { BUILTIN_ROLES } from '../builtin/registry.ts';
import { parseLine } from '@repo/line/line';
import type { AgentDefinition, LineDefinition } from '@repo/line/line';
import { parseRepoManifest } from '@repo/line/manifest';
import type { RepoManifest } from '@repo/line/manifest';
import { parseRole } from '../domain/role.ts';
import type { RoleDefinition } from '../domain/role.ts';
import {
  CELL_DIR,
  DB_NAME_ENV,
  MANIFEST_PATH,
  PORT_BASE_ENV,
  SLOT_ENV,
  isAssetName,
  linePathOf,
  rolePathOf,
} from '@repo/line/runtime-paths';
import type { ForgePort } from '../ports/forge.port.ts';
import type { FsPort, LockPort } from '@repo/host/ports/fs.port';
import type { GitPort } from '../ports/git.port.ts';
import type { OperatorEndpointPort } from '../ports/operator.port.ts';
import type {
  RunHandle,
  RunnerCatalogPort,
  RunnerPort,
  RunSpec,
} from '@repo/runners/runner.port';
import type { JobAssignment } from '@repo/contracts/jobs.contract';
import { redactSecrets } from '@repo/line/secrets';

const TAIL_CHARS = 4_000;

export type CellResources = {
  slotIndex: number;
  portBase: number;
  dbName: string;
};

export type CellDeps = {
  cellId: string;
  repoRoot: string;
  selfCommand: readonly string[];
  git: GitPort;
  fs: FsPort;
  runner: RunnerPort;
  catalog: RunnerCatalogPort;
  operator: OperatorEndpointPort;
  rootLock: LockPort;
  forgeOf: (manifest: RepoManifest) => ForgePort;
  note: (action: string, detail?: string) => Promise<void>;
  trackRunner: (
    runner: { pid: number; command: string } | null,
  ) => Promise<void>;
  signal: AbortSignal;
  resources?: CellResources;
  deliver?: boolean;
  baseRef?: string;
  branch?: string;
  skipOrderRemoval?: boolean;
  herdr?: boolean;
  replacesSha?: string;
  fallbackLine?: { name: string; text: string };
};

export type JobContext = CellDeps & {
  assignment: JobAssignment;
  manifest: RepoManifest;
  line: LineDefinition;
};

export type Workspace = {
  path: string;
  branch: string;
  baseBranch: string;
  /** where the order's own commits start */
  baseSha: string;
};

export type ProcessEnd =
  | { kind: 'exited'; exitCode: number }
  | { kind: 'timeout' }
  | { kind: 'signalled' };

export class CellStopped extends Error {}

const raceEnd = async (
  deps: CellDeps,
  handle: RunHandle,
  command: string,
  timeoutMs: number,
  finished: Promise<unknown>,
): Promise<ProcessEnd> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stopped = Promise.withResolvers<'stopped'>();
  const onStop = (): void => stopped.resolve('stopped');
  deps.signal.addEventListener('abort', onStop, { once: true });
  try {
    if (handle.pid !== undefined) {
      await deps.trackRunner({
        pid: handle.pid,
        command: handle.marker ?? command,
      });
    }
    const end = await Promise.race([
      deps.runner
        .wait(handle)
        .then(({ exitCode }) => ({ kind: 'exited' as const, exitCode })),
      finished.then(() => ({ kind: 'signalled' as const })),
      new Promise<ProcessEnd>((resolve) => {
        timer = setTimeout(() => resolve({ kind: 'timeout' }), timeoutMs);
      }),
      stopped.promise,
    ]);
    if (end === 'stopped') throw new CellStopped();
    return end;
  } finally {
    clearTimeout(timer);
    deps.signal.removeEventListener('abort', onStop);
  }
};

// Redacted before the cut: a token sliced in half would no longer match the filter.
export const tailOf = (text: string): string =>
  redactSecrets(text).slice(-TAIL_CHARS);

export const loadManifest = async (
  fs: FsPort,
  repoRoot: string,
): Promise<RepoManifest> =>
  parseRepoManifest(
    JSON.parse(await fs.readText(join(repoRoot, MANIFEST_PATH))),
  );

export const stationDirOf = (workspace: Workspace, stationId: string): string =>
  join(workspace.path, CELL_DIR, stationId);

export const readIfPresent = async (
  fs: FsPort,
  path: string,
): Promise<string | undefined> =>
  (await fs.exists(path)) ? fs.readText(path) : undefined;

/**
 * Runs one child process group until it exits, times out, `finished` resolves, or the Cell stops.
 * No process of the group survives this call.
 */
export const runTracked = async (
  deps: CellDeps,
  spec: RunSpec,
  timeoutMs: number,
  finished: Promise<unknown> = new Promise(() => undefined),
): Promise<ProcessEnd> => {
  if (deps.signal.aborted) throw new CellStopped();
  const handle = await deps.runner.start(spec);
  const sweep = async (): Promise<void> => {
    if (!(await deps.runner.abort(handle))) {
      throw new Error(`process ${handle.pid} survived abort`);
    }
    await deps.trackRunner(null).catch(() => undefined);
  };
  let end: ProcessEnd;
  try {
    end = await raceEnd(deps, handle, spec.command, timeoutMs, finished);
  } catch (error) {
    await sweep();
    throw error;
  }
  await sweep();
  return end;
};

// Read from the repo root, never a worktree: an agent must not edit its own guards.
export const loadLine = async (
  fs: FsPort,
  repoRoot: string,
  name: string,
  repoOperators?: Record<string, AgentDefinition>,
  fallback?: { name: string; text: string },
): Promise<LineDefinition> => {
  if (!isAssetName(name)) throw new Error(`invalid name "${name}"`);
  const path = linePathOf(name);
  const text =
    (await readIfPresent(fs, join(repoRoot, path))) ??
    (fallback?.name === name ? fallback.text : undefined);
  if (text === undefined) throw new Error(`missing ${path}`);
  return parseLine(text, repoOperators);
};

export const roleOf = async (
  { fs, repoRoot }: Pick<CellDeps, 'fs' | 'repoRoot'>,
  name: string,
): Promise<RoleDefinition> => {
  if (!isAssetName(name)) throw new Error(`invalid name "${name}"`);
  const path = rolePathOf(name);
  const text = await readIfPresent(fs, join(repoRoot, path));
  if (text !== undefined) return parseRole(text, BUILTIN_ROLES);
  if (Object.hasOwn(BUILTIN_ROLES, name)) {
    return parseRole(BUILTIN_ROLES[name as keyof typeof BUILTIN_ROLES]);
  }
  throw new Error(`missing ${path}`);
};

export const deliversOf = (deps: Pick<CellDeps, 'deliver'>): boolean =>
  deps.deliver !== false;

export const herdrOf = (
  deps: Pick<JobContext, 'herdr' | 'manifest'>,
): boolean => deps.herdr ?? deps.manifest.herdr;

export const resourceEnvOf = (
  job: Pick<JobContext, 'resources'>,
): Record<string, string> =>
  job.resources === undefined
    ? {}
    : {
        [SLOT_ENV]: String(job.resources.slotIndex),
        [PORT_BASE_ENV]: String(job.resources.portBase),
        [DB_NAME_ENV]: job.resources.dbName,
      };
