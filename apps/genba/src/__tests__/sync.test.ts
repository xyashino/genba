import { createServer } from 'node:http';
import type { IncomingMessage, Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OrderStatus, PrOutcome } from '@repo/contracts/enums';
import type { WorkOrder } from '@repo/contracts/orders.contract';
import { createNodeFs } from '@repo/host/fs/node-fs';
import { createProcessAdapter } from '@repo/host/process/spawn';
import { CLI_TOKEN_FILE } from '@repo/line/runtime-paths';
import { stateDirOf } from '@repo/line/state-dir';
import { runSync } from '../cli/commands/sync.ts';
import type { CliDeps } from '../cli/context.ts';

const TOKEN = 'cli-token';
const tempDirs: string[] = [];
const servers: Server[] = [];

const makeRepo = (): string => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'genba-sync-')));
  tempDirs.push(dir);
  mkdirSync(join(dir, '.genba'), { recursive: true });
  writeFileSync(
    join(dir, '.genba/config.json'),
    JSON.stringify({ project: 'demo' }),
  );
  mkdirSync(stateDirOf(dir), { recursive: true });
  writeFileSync(join(stateDirOf(dir), CLI_TOKEN_FILE), TOKEN);
  return dir;
};

const orderOf = (
  slug: string,
  status: OrderStatus,
  prNumber: number | null,
): WorkOrder => ({
  id: `ord-${slug}`,
  slug,
  title: `Task ${slug}`,
  body: 'body',
  line: 'standard',
  type: null,
  priority: 'medium',
  status,
  parentSlug: null,
  planId: null,
  prUrl:
    prNumber === null ? null : `https://github.com/org/repo/pull/${prNumber}`,
  prNumber,
  prOutcome: prNumber === null ? null : 'open',
  createdAt: '2026-11-30T10:00:00.000Z',
  updatedAt: '2026-11-30T10:00:00.000Z',
  startedAt: null,
  deliveredAt: null,
  mergedAt: null,
});

const bodyOf = async (request: IncomingMessage): Promise<unknown> => {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  const text = Buffer.concat(chunks).toString('utf8');
  return text.length === 0 ? undefined : JSON.parse(text);
};

const startDaemon = async (
  repo: string,
  orders: WorkOrder[],
): Promise<{ port: number; posted: unknown[] }> => {
  const posted: unknown[] = [];
  const server = createServer(async (request, response) => {
    const path = request.url ?? '';
    const reply = (status: number, json: unknown) => {
      response.writeHead(status, { 'content-type': 'application/json' });
      response.end(JSON.stringify(json));
    };
    if (path === '/api/v1/health') {
      return reply(200, {
        code: 200,
        repoRoot: repo,
        pid: 1,
        desired: 0,
        crashLoop: false,
        cells: [],
      });
    }
    if (path.startsWith('/api/v1/orders?') && request.method === 'GET') {
      return reply(200, {
        code: 200,
        items: orders.map((order) => ({ ...order, waitingOn: null })),
        nextCursor: null,
      });
    }
    if (path === '/api/v1/orders/sync-prs' && request.method === 'POST') {
      const body = (await bodyOf(request)) as {
        updates: { slug: string; outcome: 'merged' | 'closed' }[];
      };
      posted.push(body);
      return reply(200, {
        code: 200,
        updated: body.updates.map(({ slug, outcome }) => ({
          slug,
          status: outcome,
        })),
        skipped: [],
      });
    }
    return reply(404, { type: 'not_found', message: 'no route' });
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { port: (server.address() as AddressInfo).port, posted };
};

const forgeWith = (
  prStates: Record<number, PrOutcome>,
  asked: number[],
  failing: number[],
) => ({
  publishPr: vi.fn(),
  upsertAndonIssue: vi.fn(),
  checkAuth: async () => true,
  getPrStatus: async (_cwd: string, prNumber: number) => {
    asked.push(prNumber);
    if (failing.includes(prNumber)) throw new Error('gh pr view failed');
    return prStates[prNumber] ?? 'open';
  },
  getPrInfo: async () => {
    throw new Error('not used by sync');
  },
  getPrChecks: async () => [],
});

const depsOf = (
  repo: string,
  port: number,
  prStates: Record<number, PrOutcome>,
  asked: number[],
  outputs: string[],
  failing: number[] = [],
): CliDeps => ({
  cwd: repo,
  port,
  selfCommand: ['genba'],
  buildCommit: null,
  sourceDir: null,
  binaryPath: process.execPath,
  fs: createNodeFs(),
  readTextIfPresent: () => undefined,
  git: {} as CliDeps['git'],
  process: {
    ...createProcessAdapter(),
    run: async (_cmd, args) => ({
      exitCode: 0,
      stdout: args.includes('--git-common-dir')
        ? `${join(repo, '.git')}\n`
        : '',
      stderr: '',
    }),
  },
  catalog: {} as CliDeps['catalog'],
  forgeOf: () => forgeWith(prStates, asked, failing),
  out: (line) => outputs.push(line),
  err: vi.fn(),
});

const closeServers = () =>
  Promise.all(
    servers
      .splice(0)
      .map((server) => new Promise((resolve) => server.close(resolve))),
  );

beforeEach(() => {
  const runtimeDir = realpathSync(
    mkdtempSync(join(tmpdir(), 'genba-runtime-')),
  );
  tempDirs.push(runtimeDir);
  vi.stubEnv('XDG_RUNTIME_DIR', runtimeDir);
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await closeServers();
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('genba sync', () => {
  it('records merged and closed PRs and keeps open ones delivered', async () => {
    const repo = makeRepo();
    const { port, posted } = await startDaemon(repo, [
      orderOf('ship-login', 'delivered', 7),
      orderOf('drop-login', 'delivered', 8),
      orderOf('wait-login', 'delivered', 9),
    ]);
    const outputs: string[] = [];

    const code = await runSync(
      depsOf(repo, port, { 7: 'merged', 8: 'closed', 9: 'open' }, [], outputs),
      { json: true },
    );

    expect(code).toBe(0);
    expect(posted).toEqual([
      {
        updates: [
          { slug: 'ship-login', outcome: 'merged' },
          { slug: 'drop-login', outcome: 'closed' },
        ],
      },
    ]);
    expect(JSON.parse(outputs[0]!)).toEqual({
      updated: [
        { slug: 'ship-login', status: 'merged' },
        { slug: 'drop-login', status: 'closed' },
      ],
      open: ['wait-login'],
      skipped: [],
    });
  });

  it('leaves orders that are not delivered or have no PR out of the check', async () => {
    const repo = makeRepo();
    const { port, posted } = await startDaemon(repo, [
      orderOf('queued-one', 'queued', null),
      orderOf('merged-one', 'merged', 10),
      orderOf('no-pr', 'delivered', null),
    ]);
    const asked: number[] = [];
    const outputs: string[] = [];

    const code = await runSync(
      depsOf(repo, port, { 10: 'closed' }, asked, outputs),
      { json: true },
    );

    expect(code).toBe(0);
    expect(asked).toEqual([]);
    expect(posted).toEqual([{ updates: [] }]);
    expect(JSON.parse(outputs[0]!)).toEqual({
      updated: [],
      open: [],
      skipped: [],
    });
  });

  it('prints counts and the list of updated orders in plain text', async () => {
    const repo = makeRepo();
    const { port } = await startDaemon(repo, [
      orderOf('ship-login', 'delivered', 7),
      orderOf('drop-login', 'delivered', 8),
      orderOf('wait-login', 'delivered', 9),
    ]);
    const outputs: string[] = [];

    await runSync(
      depsOf(repo, port, { 7: 'merged', 8: 'closed', 9: 'open' }, [], outputs),
      { json: false },
    );

    expect(outputs).toEqual([
      'synced: 1 merged, 1 closed, 1 open\nship-login: merged\ndrop-login: closed',
    ]);
  });

  it('records nothing when a forge lookup fails and records every outcome on rerun', async () => {
    const repo = makeRepo();
    const { port, posted } = await startDaemon(repo, [
      orderOf('ship-login', 'delivered', 7),
      orderOf('drop-login', 'delivered', 8),
      orderOf('wait-login', 'delivered', 9),
    ]);
    const prStates: Record<number, PrOutcome> = {
      7: 'merged',
      8: 'closed',
      9: 'open',
    };
    const outputs: string[] = [];

    await expect(
      runSync(depsOf(repo, port, prStates, [], outputs, [8]), { json: true }),
    ).rejects.toThrow('gh pr view failed');
    expect(posted).toEqual([]);
    expect(outputs).toEqual([]);

    const code = await runSync(depsOf(repo, port, prStates, [], outputs), {
      json: true,
    });

    expect(code).toBe(0);
    expect(posted).toEqual([
      {
        updates: [
          { slug: 'ship-login', outcome: 'merged' },
          { slug: 'drop-login', outcome: 'closed' },
        ],
      },
    ]);
    expect(JSON.parse(outputs[0]!)).toEqual({
      updated: [
        { slug: 'ship-login', status: 'merged' },
        { slug: 'drop-login', status: 'closed' },
      ],
      open: ['wait-login'],
      skipped: [],
    });
  });

  it('refuses to sync when no daemon is running', async () => {
    const repo = makeRepo();
    const { port } = await startDaemon(repo, []);
    await closeServers();

    await expect(
      runSync(depsOf(repo, port, {}, [], []), { json: false }),
    ).rejects.toThrow('no genba daemon is running: run `genba start`');
  });
});
