import { createServer } from 'node:http';
import type { Server } from 'node:http';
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
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createNodeFs } from '@repo/host/fs/node-fs';
import { createProcessAdapter } from '@repo/host/process/spawn';
import { CLI_TOKEN_FILE, DATA_DIR } from '@repo/line/runtime-paths';
import { runStats } from '../cli/commands/stats.ts';
import type { CliDeps } from '../cli/context.ts';

const TOKEN = 'cli-token';
const tempDirs: string[] = [];
const servers: Server[] = [];

const SHIPPED_STATS = {
  code: 200,
  orders: {
    total: 4,
    queued: 1,
    running: 0,
    blocked: 0,
    delivered: 1,
    merged: 1,
    closed: 1,
    cancelled: 0,
  },
  firstPassYield: 0.5,
  autonomousRate: 1,
  mergeRate: 0.5,
};

const UNSHIPPED_STATS = {
  code: 200,
  orders: {
    total: 1,
    queued: 1,
    running: 0,
    blocked: 0,
    delivered: 0,
    merged: 0,
    closed: 0,
    cancelled: 0,
  },
  firstPassYield: null,
  autonomousRate: null,
  mergeRate: null,
};

const makeRepo = (): string => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'genba-stats-')));
  tempDirs.push(dir);
  mkdirSync(join(dir, '.genba'), { recursive: true });
  writeFileSync(
    join(dir, '.genba/config.json'),
    JSON.stringify({ project: 'demo' }),
  );
  mkdirSync(join(dir, DATA_DIR), { recursive: true });
  writeFileSync(join(dir, DATA_DIR, CLI_TOKEN_FILE), TOKEN);
  return dir;
};

const startDaemon = async (repo: string, stats: unknown): Promise<number> => {
  const server = createServer((request, response) => {
    const reply = (status: number, json: unknown) => {
      response.writeHead(status, { 'content-type': 'application/json' });
      response.end(JSON.stringify(json));
    };
    if (request.url === '/api/v1/health') {
      return reply(200, {
        repoRoot: repo,
        pid: 1,
        desired: 0,
        crashLoop: false,
        cells: [],
      });
    }
    if (request.url === '/api/v1/factory/stats') return reply(200, stats);
    return reply(404, { type: 'not_found', message: 'no route' });
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return (server.address() as AddressInfo).port;
};

const depsOf = (repo: string, port: number, outputs: string[]): CliDeps => ({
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
  forgeOf: () => {
    throw new Error('stats never calls the forge');
  },
  out: (line) => outputs.push(line),
  err: vi.fn(),
});

afterEach(async () => {
  await Promise.all(
    servers
      .splice(0)
      .map((server) => new Promise((resolve) => server.close(resolve))),
  );
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('genba stats', () => {
  it('prints counts and percentages as a table', async () => {
    const repo = makeRepo();
    const port = await startDaemon(repo, SHIPPED_STATS);
    const outputs: string[] = [];

    const code = await runStats(depsOf(repo, port, outputs), { json: false });

    expect(code).toBe(0);
    expect(outputs[0]).toMatch(/^METRIC\s+VALUE$/m);
    expect(outputs[0]).toMatch(/^merged\s+1$/m);
    expect(outputs[0]).toMatch(/^first-pass yield\s+50\.0%$/m);
    expect(outputs[0]).toMatch(/^autonomous rate\s+100\.0%$/m);
    expect(outputs[0]).toMatch(/^merge rate\s+50\.0%$/m);
  });

  it('prints n/a for rates without a denominator', async () => {
    const repo = makeRepo();
    const port = await startDaemon(repo, UNSHIPPED_STATS);
    const outputs: string[] = [];

    await runStats(depsOf(repo, port, outputs), { json: false });

    expect(outputs[0]).toMatch(/^first-pass yield\s+n\/a$/m);
    expect(outputs[0]).toMatch(/^autonomous rate\s+n\/a$/m);
    expect(outputs[0]).toMatch(/^merge rate\s+n\/a$/m);
    expect(outputs[0]).not.toContain('NaN');
  });

  it('prints the stats as JSON with nulls for empty rates', async () => {
    const repo = makeRepo();
    const port = await startDaemon(repo, UNSHIPPED_STATS);
    const outputs: string[] = [];

    await runStats(depsOf(repo, port, outputs), { json: true });

    expect(JSON.parse(outputs[0]!)).toEqual(UNSHIPPED_STATS);
  });
});
