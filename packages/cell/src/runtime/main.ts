import { createLoopbackApi } from '../adapters/http/loopback-api.ts';
import {
  CELL_TOKEN_ENV,
  DAEMON_URL_ENV,
  DB_NAME_ENV,
  PORT_BASE_ENV,
  REPO_ROOT_ENV,
  SLOT_ENV,
} from '@repo/line/runtime-paths';
import type { CellResources } from './context.ts';
import { cellDepsOf } from './deps.ts';
import { runCellLoop } from './loop.ts';

const parseResources = (env: NodeJS.ProcessEnv): CellResources | undefined => {
  const slotRaw = env[SLOT_ENV];
  const portBaseRaw = env[PORT_BASE_ENV];
  const dbName = env[DB_NAME_ENV];
  if (slotRaw === undefined || portBaseRaw === undefined || !dbName) {
    return undefined;
  }
  const slotIndex = Number(slotRaw);
  const portBase = Number(portBaseRaw);
  if (
    !Number.isInteger(slotIndex) ||
    slotIndex < 0 ||
    !Number.isInteger(portBase) ||
    portBase < 1 ||
    portBase > 65_535
  ) {
    return undefined;
  }
  return { slotIndex, portBase, dbName };
};

export const runCell = async (cellId: string): Promise<number> => {
  const url = process.env[DAEMON_URL_ENV];
  const token = process.env[CELL_TOKEN_ENV];
  const repoRoot = process.env[REPO_ROOT_ENV];
  if (!url || !token || !repoRoot) {
    console.error('genba __cell is started by the daemon only');
    return 1;
  }
  const api = createLoopbackApi({ url, token });
  const stop = new AbortController();
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.on(signal, () => stop.abort());
  }
  await runCellLoop(
    cellDepsOf({
      cellId,
      repoRoot,
      api,
      signal: stop.signal,
      resources: parseResources(process.env),
      trackRunner: async (runner) => {
        await api.request('POST', '/cells/runner', { runner });
      },
      log: (line) => console.log(`${new Date().toISOString()} ${line}`),
    }),
  );
  return 0;
};
