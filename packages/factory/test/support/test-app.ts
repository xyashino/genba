import { createSystemClock } from '@repo/host/process/system-clock';
import { createEdaEventBus } from '#adapters/eda/event-bus.adapter.ts';
import { createTokenAuth } from '#adapters/auth/token-auth.adapter.ts';
import { createSqliteStore } from '#adapters/sqlite/store.ts';
import { createApp } from '#app.ts';
import { createTransport } from '#bootstrap/transport.ts';
import type { Supervisor } from '#application/services/cells/supervisor.ts';
import { createLineLoader } from '#application/core/lines.ts';
import { STANDARD_LINE } from './standard-line.ts';

export const PORT = 7072;
export const CLI_TOKEN = 'cli-token';
export const CELL_TOKEN = 'cell-token';

const idleSupervisor: Supervisor = {
  recover: async () => undefined,
  scale: async () => undefined,
  reconcile: async () => undefined,
  status: () => ({ desired: 0, crashLoop: false, cells: [] }),
  cellOfToken: (token) => (token === CELL_TOKEN ? 'cell-1' : undefined),
  isStopping: () => false,
  setRunner: () => undefined,
  stopCellOfJob: async () => undefined,
  stopAll: async () => undefined,
};

type CallOptions = {
  token?: string;
  body?: unknown;
  headers?: Record<string, string>;
  signal?: AbortSignal;
};

export const createTestApp = () => {
  const store = createSqliteStore(':memory:');
  const events = createEdaEventBus(store);
  let ids = 0;
  const app = createApp(
    createTransport({
      store,
      clock: createSystemClock(),
      newId: (prefix) => `${prefix}-${(ids += 1)}`,
      publish: events.publish,
      lineOf: createLineLoader(() => STANDARD_LINE),
      supervisor: idleSupervisor,
      events,
      repoRoot: '/repo',
      shutdown: () => undefined,
      auth: createTokenAuth(CLI_TOKEN, idleSupervisor.cellOfToken),
    }),
    { port: PORT },
  );
  const call = async (
    method: 'GET' | 'POST',
    path: string,
    { token = CLI_TOKEN, body, headers, signal }: CallOptions = {},
  ): Promise<Response> =>
    app.request(`/api/v1${path}`, {
      method,
      signal,
      headers: {
        host: `127.0.0.1:${PORT}`,
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  return { call, events };
};
