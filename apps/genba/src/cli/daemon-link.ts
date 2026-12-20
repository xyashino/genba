import { join } from 'node:path';
import { healthContract } from '@repo/contracts/factory.contract';
import { z } from 'zod';
import { createLoopbackApi } from '@repo/cell/adapters/http/loopback-api';
import {
  ADDR_FILE,
  CLI_TOKEN_FILE,
  DAEMON_HOST,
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
  url: string;
};

type DaemonTarget = {
  url: string;
  port: number;
};

export class PortConflictError extends CliError {}

const portHint = (port: number): string =>
  `another genba daemon holds port ${port}: stop it, or set ${PORT_ENV}`;

const parseAddrTarget = (raw: string): DaemonTarget | null => {
  const trimmed = raw.trim();
  if (trimmed === '') return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (
    parsed.protocol !== 'http:' ||
    parsed.hostname !== DAEMON_HOST ||
    parsed.pathname !== '/' ||
    parsed.search !== '' ||
    parsed.hash !== ''
  ) {
    return null;
  }
  const port = Number(parsed.port);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) return null;
  return { url: daemonUrlOf(port), port };
};

const targetOf = async (
  deps: CliDeps,
  root: string,
): Promise<DaemonTarget | null> => {
  if (deps.port !== null) {
    return { url: daemonUrlOf(deps.port), port: deps.port };
  }
  const addrPath = join(stateDirOf(root), ADDR_FILE);
  if (!(await deps.fs.exists(addrPath))) return null;
  return parseAddrTarget(await deps.fs.readText(addrPath));
};

export const findDaemon = async (deps: CliDeps): Promise<DaemonLink | null> => {
  const root = realpathOf(deps, await repoRootOf(deps));
  const target = await targetOf(deps, root);
  if (target === null) return null;
  const tokenPath = join(stateDirOf(root), CLI_TOKEN_FILE);
  const token = (await deps.fs.exists(tokenPath))
    ? (await deps.fs.readText(tokenPath)).trim()
    : 'none';
  const api = createLoopbackApi({ url: target.url, token });
  try {
    const health = healthSchema.parse(await api.request('GET', '/health'));
    if (health.repoRoot !== root) {
      throw new PortConflictError(portHint(target.port));
    }
    return { api, health, url: target.url };
  } catch (error) {
    if (error instanceof ApiUnreachableError) return null;
    if (error instanceof ApiError && error.status === 401) {
      throw new CliError(portHint(target.port));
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
