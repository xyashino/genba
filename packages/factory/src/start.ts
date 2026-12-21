import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { createNodeFs } from '@repo/host/fs/node-fs';
import { createFileLock } from '@repo/host/fs/lock';
import { createPidFile } from '@repo/host/fs/pid-file';
import { createProcessAdapter } from '@repo/host/process/spawn';
import { createHerdrWorkspaces } from '@repo/host/herdr-workspaces';
import { ensurePrivateDir } from '@repo/host/fs/private-dir';
import {
  ADDR_FILE,
  CLI_TOKEN_FILE,
  DAEMON_HOST,
  DATA_DIR,
  DB_FILE,
  PORT_ENV,
  daemonUrlOf,
  portOf,
} from '@repo/line/runtime-paths';
import { stateDirOf } from '@repo/line/state-dir';
import { createCellHomes } from './application/services/cells/cell-homes.ts';
import { createTokenAuth } from './adapters/auth/token-auth.adapter.ts';
import { createApp } from './app.ts';
import { createFactoryCore, createTransport } from './bootstrap/transport.ts';
import { MAX_BODY_BYTES, RECONCILE_MS, TOKEN_BYTES } from './config.ts';
import { createSupervisor } from './application/services/cells/supervisor.ts';

const DAEMON_MARKER = '__daemon';

export type FactoryOptions = {
  repoRoot: string;
  selfCommand: readonly string[];
  cellVerb: string;
};

const newToken = (): string => randomBytes(TOKEN_BYTES).toString('hex');

const isDaemonAlive = async (
  processes: ReturnType<typeof createProcessAdapter>,
  pid: number,
): Promise<boolean> => {
  if (!processes.isAlive(pid)) return false;
  if (pid === process.pid) return true;
  const command = await processes.commandOf(pid);
  return command !== null && command.includes(DAEMON_MARKER);
};

export const startFactory = async ({
  repoRoot,
  selfCommand,
  cellVerb,
}: FactoryOptions): Promise<number> => {
  const root = realpathSync(repoRoot);
  const dataDir = join(root, DATA_DIR);
  const stateDir = stateDirOf(root);
  const requestedPort = portOf(process.env[PORT_ENV]);
  const bindPort = requestedPort ?? 0;
  const fs = createNodeFs();
  const processes = createProcessAdapter();
  const pidFile = createPidFile('daemon.pid', (pid) =>
    isDaemonAlive(processes, pid),
  );
  if (!(await pidFile.acquire(dataDir, process.pid))) {
    console.error('a genba daemon already serves this repo');
    return 1;
  }
  const { events, context } = createFactoryCore({
    dbPath: join(dataDir, DB_FILE),
    readRepo: (path) => {
      const full = join(root, path);
      return existsSync(full) ? readFileSync(full, 'utf8') : undefined;
    },
  });
  const cliToken = newToken();
  const stopped = Promise.withResolvers<void>();
  const appRef: { current: ReturnType<typeof createApp> | null } = {
    current: null,
  };
  let server: ReturnType<typeof Bun.serve>;
  try {
    // Bind before touching anything a running daemon might own.
    server = Bun.serve({
      hostname: DAEMON_HOST,
      port: bindPort,
      maxRequestBodySize: MAX_BODY_BYTES,
      // An SSE client stays open far longer than the default idle limit.
      idleTimeout: 0,
      fetch: (request) =>
        appRef.current === null
          ? new Response('starting', { status: 503 })
          : appRef.current.fetch(request),
    });
  } catch (error) {
    console.error(
      `cannot listen on ${DAEMON_HOST}:${bindPort}: ${String(error)}`,
    );
    context.store.close();
    await pidFile.remove(dataDir);
    return 1;
  }
  const port = server.port ?? bindPort;
  const daemonUrl = daemonUrlOf(port);
  const supervisor = createSupervisor({
    homes: createCellHomes({
      fs,
      repoRoot: root,
      selfCommand,
      now: () => new Date().toISOString(),
      warn: (message) => console.error(message),
      workspaces: createHerdrWorkspaces({
        process: processes,
        fs,
        lock: createFileLock('herdr.lock'),
        dataDir,
      }),
    }),
    context,
    process: processes,
    fs,
    repoRoot: root,
    dataDir,
    daemonUrl,
    cellCommand: [...selfCommand, cellVerb],
    newToken,
  });
  appRef.current = createApp(
    createTransport({
      ...context,
      supervisor,
      events,
      repoRoot: root,
      shutdown: () => stopped.resolve(),
      auth: createTokenAuth(cliToken, supervisor.cellOfToken),
    }),
    { port },
  );
  await supervisor.recover();
  ensurePrivateDir(stateDir);
  await fs.writeText(join(stateDir, CLI_TOKEN_FILE), cliToken, 0o600);
  await fs.writeText(join(stateDir, ADDR_FILE), daemonUrl, 0o600);
  const timer = setInterval(() => {
    supervisor.reconcile().catch((error: unknown) => console.error(error));
  }, RECONCILE_MS);
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => {
      void supervisor.stopAll().finally(() => stopped.resolve());
    });
  }
  console.log(`genba daemon on ${daemonUrl} for ${root}`);
  await stopped.promise;
  clearInterval(timer);
  await server.stop(true);
  context.store.close();
  await fs.remove(join(stateDir, ADDR_FILE));
  await fs.remove(join(stateDir, CLI_TOKEN_FILE));
  await pidFile.remove(dataDir);
  return 0;
};
