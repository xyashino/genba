import { join } from 'node:path';
import { healthContract } from '@repo/contracts/factory.contract';
import { z } from 'zod';
import { createLoopbackApi } from '@repo/cell/adapters/http/loopback-api';
import {
  CLI_TOKEN_FILE,
  DATA_DIR,
  PORT_ENV,
  daemonUrlOf,
} from '@repo/line/runtime-paths';
import { stateDirOf } from '@repo/line/state-dir';
import {
  ApiError,
  ApiUnreachableError,
} from '@repo/cell/ports/loopback-api.port';
import type { LoopbackApiPort } from '@repo/cell/ports/loopback-api.port';
import type { CliDeps } from './context.ts';
import { CliError, realpathOf, repoRootOf } from './context.ts';

const BOOT_TIMEOUT_MS = 15_000;
const POLL_MS = 100;
const LOG_TAIL_CHARS = 2_000;

export const healthSchema = healthContract.out[200];

export type Health = z.infer<typeof healthSchema>;

export type DaemonLink = {
  api: LoopbackApiPort;
  health: Health;
};

export class PortConflictError extends CliError {}

const portHint = (port: number): string =>
  `another genba daemon holds port ${port}: stop it, or set ${PORT_ENV}`;

/** The running daemon of this repo, or null when none answers. */
export const findDaemon = async (deps: CliDeps): Promise<DaemonLink | null> => {
  const root = realpathOf(deps, await repoRootOf(deps));
  const tokenPath = join(stateDirOf(root), CLI_TOKEN_FILE);
  const token = (await deps.fs.exists(tokenPath))
    ? (await deps.fs.readText(tokenPath)).trim()
    : 'none';
  const api = createLoopbackApi({ url: daemonUrlOf(deps.port), token });
  try {
    const health = healthSchema.parse(await api.request('GET', '/health'));
    if (health.repoRoot !== root) {
      throw new PortConflictError(portHint(deps.port));
    }
    return { api, health };
  } catch (error) {
    if (error instanceof ApiUnreachableError) return null;
    if (error instanceof ApiError && error.status === 401) {
      throw new CliError(portHint(deps.port));
    }
    throw error;
  }
};

export const requireDaemon = async (deps: CliDeps): Promise<DaemonLink> => {
  const link = await findDaemon(deps);
  if (link === null) {
    throw new CliError('no genba daemon is running: run `genba start`');
  }
  return link;
};

export const ensureDaemon = async (deps: CliDeps): Promise<DaemonLink> => {
  const running = await findDaemon(deps);
  if (running !== null) return running;
  const root = realpathOf(deps, await repoRootOf(deps));
  const logPath = join(root, DATA_DIR, 'logs', 'daemon.log');
  await deps.git.excludeLocally(root, `${DATA_DIR}/`);
  const [command = '', ...prefix] = deps.selfCommand;
  const pid = await deps.process.spawnDetached({
    command,
    args: [...prefix, '__daemon'],
    env: {},
    cwd: root,
    logPath,
  });
  const deadline = Date.now() + BOOT_TIMEOUT_MS;
  while (Date.now() < deadline && deps.process.isAlive(pid)) {
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    // The token file appears only once the daemon is ready, so earlier 401s are expected.
    const link = await findDaemon(deps).catch((error) => {
      if (error instanceof PortConflictError) throw error;
      if (error instanceof CliError) return null;
      throw error;
    });
    if (link !== null) return link;
  }
  const log = (await deps.fs.exists(logPath))
    ? await deps.fs.readText(logPath)
    : '';
  throw new CliError(
    `the genba daemon did not start\n${log.slice(-LOG_TAIL_CHARS)}`,
  );
};
