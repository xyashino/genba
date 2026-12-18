import { randomBytes } from 'node:crypto';
import { createApp } from './app.ts';
import { createFactoryCore, createTransport } from './bootstrap/transport.ts';
import { createCellHomes } from './application/services/cells/cell-homes.ts';
import type { CellHomeDeps } from './application/services/cells/cell-homes.ts';
import type { Supervisor } from './application/services/cells/supervisor.ts';
import { ID_BYTES } from './config.ts';

const EMBEDDED_PORT = 0;
export const EMBEDDED_URL = 'http://factory.embedded';

export type EmbeddedFactoryOptions = {
  cellId: string;
  /** a repo file by relative path, or undefined when it is missing */
  readRepo: (path: string) => string | undefined;
  homes: CellHomeDeps;
};

// The caller owns its only Cell, so there is nothing to spawn, stop, or respawn.
const noFleet: Supervisor = {
  recover: async () => undefined,
  scale: async () => undefined,
  reconcile: async () => undefined,
  status: () => ({ desired: 0, crashLoop: false, cells: [] }),
  cellOfToken: () => undefined,
  isStopping: () => false,
  setRunner: () => undefined,
  stopCellOfJob: async () => undefined,
  stopAll: async () => undefined,
};

export const createEmbeddedFactory = ({
  cellId,
  readRepo,
  homes,
}: EmbeddedFactoryOptions) => {
  const { store, events, context } = createFactoryCore({
    dbPath: ':memory:',
    readRepo,
  });
  const token = randomBytes(ID_BYTES).toString('hex');
  const cliToken = randomBytes(ID_BYTES).toString('hex');
  const app = createApp(
    createTransport({
      ...context,
      events,
      supervisor: noFleet,
      repoRoot: '',
      shutdown: () => undefined,
      auth: {
        verify: (bearer) => {
          if (bearer === cliToken) return { kind: 'cli' };
          return bearer === token ? { kind: 'cell', cellId } : null;
        },
      },
    }),
    { port: EMBEDDED_PORT },
  );
  return {
    cliToken,
    cellToken: token,
    homes: createCellHomes(homes),
    fetch: async (url: string, init: RequestInit = {}): Promise<Response> => {
      const headers = new Headers(init.headers);
      headers.set('host', `127.0.0.1:${EMBEDDED_PORT}`);
      return app.request(url, { ...init, headers });
    },
    order: (slug: string) => store.findOrder(slug),
    jobsOf: (orderId: string) => store.jobsOf(orderId),
    close: () => store.close(),
  };
};
