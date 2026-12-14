import { chmod, copyFile, rename } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { EXIT } from '../../domain/exit-codes.ts';
import type { CliDeps } from '../context.ts';
import { CliError } from '../context.ts';
import { ensureDaemon, findDaemon } from '../daemon-link.ts';
import { runStop } from './daemon.ts';

export const REPO_ENV = 'GENBA_REPO';
const DEFAULT_BRANCH = 'main';
const ENTRY = 'apps/genba/src/bin.ts';
const BUILT_DIR = 'apps/genba/dist';
const SHORT_SHA = 7;
const WIN = process.platform === 'win32';
const BUILT_NAME = WIN ? 'genba.exe' : 'genba';

export type UpdateOptions = {
  repo?: string;
  force: boolean;
  noRestart: boolean;
};

const shortOf = (sha: string): string => sha.slice(0, SHORT_SHA);

const runChecked = async (
  deps: CliDeps,
  command: string,
  args: readonly string[],
  cwd: string,
  failure: string,
): Promise<string> => {
  const result = await deps.process.run(command, args, cwd);
  if (result.exitCode !== 0) {
    throw new CliError(
      `${failure}: ${(result.stderr || result.stdout).trim()}`,
    );
  }
  return result.stdout.trim();
};

const sourceOf = async (
  deps: CliDeps,
  repo: string | undefined,
): Promise<string> => {
  const source = repo === undefined ? deps.sourceDir : resolve(deps.cwd, repo);
  if (source === null) {
    throw new CliError(
      'cannot find the Genba checkout: pass --repo <path> or set GENBA_REPO',
    );
  }
  if (!(await deps.fs.exists(join(source, ENTRY)))) {
    throw new CliError(
      `${source} is not a Genba checkout (${ENTRY} is missing): pass --repo <path> to the Genba checkout`,
    );
  }
  return source;
};

const assertReadyToUpdate = async (
  deps: CliDeps,
  source: string,
  force: boolean,
): Promise<void> => {
  const status = await runChecked(
    deps,
    'git',
    ['status', '--porcelain'],
    source,
    'cannot read the Genba checkout status',
  );
  if (status !== '') {
    throw new CliError(
      `${source} has uncommitted changes: commit or stash them, then run genba update again`,
    );
  }
  const branch = await runChecked(
    deps,
    'git',
    ['rev-parse', '--abbrev-ref', 'HEAD'],
    source,
    'cannot read the Genba checkout branch',
  );
  if (branch !== DEFAULT_BRANCH && !force) {
    throw new CliError(
      `${source} is on ${branch}, not ${DEFAULT_BRANCH}: check out ${DEFAULT_BRANCH} or pass --force`,
    );
  }
};

const replaceBinary = async (
  deps: CliDeps,
  built: string,
  target: string,
): Promise<void> => {
  if (deps.installBinary !== undefined) {
    await deps.installBinary(built, target);
    return;
  }
  const staged = `${target}.new`;
  await copyFile(built, staged);
  if (!WIN) await chmod(staged, 0o755);
  await rename(staged, target);
};

const withRecovery = async <T>(
  step: Promise<T>,
  recovery: string,
): Promise<T> => {
  try {
    return await step;
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new CliError(`${reason}\n${recovery}`);
  }
};

const runningDaemonOf = async (deps: CliDeps) => {
  const inRepo = await deps.process.run(
    'git',
    ['rev-parse', '--git-dir'],
    deps.cwd,
  );
  return inRepo.exitCode === 0 ? findDaemon(deps) : null;
};

const reloadDaemon = async (
  deps: CliDeps,
  { force, noRestart }: Pick<UpdateOptions, 'force' | 'noRestart'>,
): Promise<void> => {
  if (noRestart) {
    deps.out(
      'if a daemon is running, restart it to load this binary: `genba stop && genba start`',
    );
    return;
  }
  const link = await withRecovery(
    runningDaemonOf(deps),
    'binary updated, daemon state unknown: run `genba doctor`',
  );
  if (link === null) return;
  const busy = link.health.cells.filter((cell) => cell.state === 'running');
  if (busy.length > 0 && !force) {
    deps.err(
      `active cell(s) ${busy.map((cell) => cell.cellId).join(', ')} still run the previous binary: once idle, run \`genba stop && genba start\``,
    );
    return;
  }
  const { desired } = link.health;
  await withRecovery(
    runStop(deps),
    'binary updated, daemon still runs the previous binary: run `genba stop && genba start`',
  );
  const { api } = await withRecovery(
    ensureDaemon(deps),
    `binary updated, daemon stopped, restart failed: run \`genba start ${desired}\``,
  );
  await withRecovery(
    api.request('POST', '/cells/scale', { count: desired }),
    `binary updated, daemon running, scale failed: run \`genba scale ${desired}\``,
  );
  deps.out(`genba restarted with ${desired} cell(s)`);
};

export const runUpdate = async (
  deps: CliDeps,
  { repo, force, noRestart }: UpdateOptions,
): Promise<number> => {
  if (deps.buildCommit === null) {
    throw new CliError(
      'genba update only replaces compiled binaries: run `bun run build && node scripts/install.mjs` in the Genba checkout',
    );
  }
  const source = await sourceOf(deps, repo);
  await assertReadyToUpdate(deps, source, force);
  await runChecked(
    deps,
    'git',
    ['pull', '--ff-only'],
    source,
    'git pull --ff-only failed',
  );
  const head = await runChecked(
    deps,
    'git',
    ['rev-parse', 'HEAD'],
    source,
    'cannot read HEAD',
  );
  if (head === deps.buildCommit && !force) {
    deps.out(`genba is already up to date (${shortOf(head)})`);
    return EXIT.ok;
  }
  await runChecked(
    deps,
    'bun',
    ['install', '--frozen-lockfile'],
    source,
    'bun install --frozen-lockfile failed',
  );
  await runChecked(
    deps,
    'bun',
    ['run', 'build'],
    source,
    'bun run build failed',
  );
  const built = join(source, BUILT_DIR, BUILT_NAME);
  if (!(await deps.fs.exists(built))) {
    throw new CliError(`the build did not produce ${built}`);
  }
  await replaceBinary(deps, built, deps.binaryPath);
  deps.out(`genba updated to ${shortOf(head)}: ${deps.binaryPath}`);
  await reloadDaemon(deps, { force, noRestart });
  return EXIT.ok;
};
