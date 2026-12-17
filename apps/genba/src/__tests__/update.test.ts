import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { tempDir } from '@repo/cell/__tests__/support/stub-bin';
import { createGitAdapter, createRunnerCatalog } from '@repo/cell/probes';
import { createNodeFs } from '@repo/host/fs/node-fs';
import type { ProcessPort, ProcessResult } from '@repo/host/ports/process.port';
import { createProcessAdapter } from '@repo/host/process/spawn';
import { EXIT } from '../domain/exit-codes.ts';
import type { CliDeps } from '../cli/context.ts';
import type { Health } from '../cli/daemon-link.ts';
import { runCli } from '../cli/main.ts';

const REPO_ENV = 'GENBA_REPO';
const API = '/api/v1';
const ENTRY = join('apps/genba/src/bin.ts');
const BUILT = join('apps/genba/dist/genba');
const OLD_COMMIT = 'aaaaaaa1111111111111111111111111111111aa';
const NEW_COMMIT = 'bbbbbbb2222222222222222222222222222222bb';
const OLD_BINARY = 'old build';
const NEW_BINARY = 'new build';
const OLD_PID = 4242;
const NEW_PID = 5151;

const work = tempDir('update');
const servers: Server[] = [];

type Cell = Health['cells'][number];

type FakeDaemon = {
  up: boolean;
  pid: number;
  repoRoot: string;
  desired: number;
  cells: Cell[];
  requests: string[];
  alive: Set<number>;
  stuck: boolean;
  startFails: boolean;
  scaleFails: boolean;
};

type Script = {
  status?: string;
  branch?: string;
  head?: string;
  pullFails?: boolean;
  installFails?: boolean;
  buildFails?: boolean;
  buildCommit?: string | null;
  sourceDir?: string | null;
  daemon?: {
    cells: Cell[];
    desired?: number;
    repoRoot?: string;
    stuck?: boolean;
    startFails?: boolean;
    scaleFails?: boolean;
  };
};

const idle = (cellId: string): Cell => ({
  cellId,
  pid: 1,
  state: 'idle',
  jobId: null,
  startedAt: '2026-01-01T00:00:00.000Z',
});

const busy = (cellId: string): Cell => ({
  cellId,
  pid: 2,
  state: 'running',
  jobId: 'job-9',
  startedAt: '2026-01-01T00:00:00.000Z',
});

const ok = (stdout = ''): ProcessResult => ({
  exitCode: 0,
  stdout,
  stderr: '',
});

const fail = (stderr: string): ProcessResult => ({
  exitCode: 1,
  stdout: '',
  stderr,
});

const plainDir = (): string => mkdtempSync(join(work, 'plain-'));

const bodyOf = async (request: IncomingMessage): Promise<unknown> => {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  const text = Buffer.concat(chunks).toString('utf8');
  return text.length === 0 ? undefined : JSON.parse(text);
};

const replyWith = (
  response: ServerResponse,
  status: number,
  json: unknown,
): void => {
  response.writeHead(status, { 'content-type': 'application/json' });
  response.end(JSON.stringify(json));
};

const serveDaemon = async (
  request: IncomingMessage,
  response: ServerResponse,
  fake: FakeDaemon,
): Promise<void> => {
  if (!fake.up) {
    request.socket.destroy();
    return;
  }
  const path = (request.url ?? '').replace(API, '');
  if (request.method === 'GET' && path === '/health') {
    return replyWith(response, 200, {
      code: 200,
      repoRoot: fake.repoRoot,
      pid: fake.pid,
      desired: fake.desired,
      crashLoop: false,
      cells: fake.cells,
    });
  }
  const body = await bodyOf(request);
  fake.requests.push(
    `${request.method} ${path} ${body === undefined ? 'null' : JSON.stringify(body)}`,
  );
  if (request.method === 'POST' && path === '/shutdown') {
    fake.up = false;
    if (!fake.stuck) fake.alive.delete(fake.pid);
    return replyWith(response, 200, {});
  }
  if (request.method === 'POST' && path === '/cells/scale') {
    if (fake.scaleFails) {
      return replyWith(response, 500, {
        type: 'scale_failed',
        message: 'scale refused',
      });
    }
    const { count } = body as { count: number };
    fake.desired = count;
    fake.cells = Array.from({ length: count }, (_, index) =>
      idle(`cell-${index + 1}`),
    );
    return replyWith(response, 200, {});
  }
  return replyWith(response, 404, { type: 'not_found', message: 'no route' });
};

const startDaemonServer = async (fake: FakeDaemon): Promise<number> => {
  const server = createServer((request, response) => {
    void serveDaemon(request, response, fake);
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return (server.address() as AddressInfo).port;
};

const runnerOf =
  (source: string, script: Script, calls: string[]): ProcessPort['run'] =>
  async (command, args) => {
    const line = [command, ...args].join(' ');
    calls.push(line);
    switch (line) {
      case 'git status --porcelain':
        return ok(script.status ?? '');
      case 'git rev-parse --abbrev-ref HEAD':
        return ok(script.branch ?? 'main');
      case 'git rev-parse --git-dir':
        return ok('.git');
      case 'git rev-parse --path-format=absolute --git-common-dir':
        return ok(join(source, '.git'));
      case 'git pull --ff-only':
        return script.pullFails ? fail('Not possible to fast-forward') : ok();
      case 'git rev-parse HEAD':
        return ok(script.head ?? NEW_COMMIT);
      case 'bun install --frozen-lockfile':
        return script.installFails ? fail('lockfile is out of date') : ok();
      case 'bun run build':
        if (script.buildFails) return fail('compile error');
        mkdirSync(join(source, 'apps/genba/dist'), { recursive: true });
        writeFileSync(join(source, BUILT), NEW_BINARY);
        return ok();
      default:
        throw new Error(`unexpected command: ${line}`);
    }
  };

const setup = async (script: Script = {}) => {
  const source = mkdtempSync(join(work, 'checkout-'));
  mkdirSync(join(source, 'apps/genba/src'), { recursive: true });
  writeFileSync(join(source, ENTRY), '');
  const binaryPath = join(mkdtempSync(join(work, 'bin-')), 'genba');
  writeFileSync(binaryPath, OLD_BINARY);

  const calls: string[] = [];
  const fake: FakeDaemon = {
    up: script.daemon !== undefined,
    pid: OLD_PID,
    repoRoot: script.daemon?.repoRoot ?? realpathSync(source),
    desired: script.daemon?.desired ?? 0,
    cells: script.daemon?.cells ?? [],
    requests: [],
    alive: new Set(script.daemon === undefined ? [] : [OLD_PID]),
    stuck: script.daemon?.stuck ?? false,
    startFails: script.daemon?.startFails ?? false,
    scaleFails: script.daemon?.scaleFails ?? false,
  };
  const port = await startDaemonServer(fake);

  const processes: ProcessPort = {
    ...createProcessAdapter(),
    run: runnerOf(source, script, calls),
    isAlive: (pid) => fake.alive.has(pid),
    spawnDetached: async () => {
      if (!fake.startFails) {
        fake.up = true;
        fake.pid = NEW_PID;
        fake.cells = [];
        fake.desired = 0;
        fake.alive.add(NEW_PID);
      }
      return NEW_PID;
    },
  };
  const deps: CliDeps = {
    cwd: source,
    port,
    selfCommand: ['genba'],
    buildCommit:
      script.buildCommit === undefined ? OLD_COMMIT : script.buildCommit,
    sourceDir: script.sourceDir === undefined ? source : script.sourceDir,
    binaryPath,
    fs: createNodeFs(),
    readTextIfPresent: () => undefined,
    git: { ...createGitAdapter(processes), excludeLocally: async () => {} },
    process: processes,
    catalog: createRunnerCatalog(async () => true),
    forgeOf: () => {
      throw new Error('not used by update');
    },
    out: (text) => console.log(text),
    err: (text) => console.error(text),
  };
  return {
    binaryPath,
    calls,
    fake,
    deps,
    run: (...argv: string[]) => runCli(['update', ...argv], deps),
  };
};

const readBinary = (path: string): string => readFileSync(path, 'utf8');

const closeServer = (server: Server): Promise<void> =>
  new Promise((resolve) => {
    server.closeAllConnections();
    server.close(() => resolve());
  });

describe('genba update', () => {
  const globals = { outs: [] as string[], errs: [] as string[] };
  let savedRepo: string | undefined;

  beforeEach(() => {
    globals.outs = [];
    globals.errs = [];
    savedRepo = process.env[REPO_ENV];
    delete process.env[REPO_ENV];
    vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
      globals.outs.push(args.map(String).join(' '));
    });
    vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
      globals.errs.push(args.map(String).join(' '));
    });
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    if (savedRepo === undefined) delete process.env[REPO_ENV];
    else process.env[REPO_ENV] = savedRepo;
    await Promise.all(servers.splice(0).map(closeServer));
  });

  it('refuses to replace a binary that runs from source', async () => {
    const { run, binaryPath, calls } = await setup({ buildCommit: null });

    const code = await run('--no-restart');

    expect(code).toBe(EXIT.refused);
    expect(globals.errs.join('\n')).toContain('compiled binaries');
    expect(calls).toEqual([]);
    expect(readBinary(binaryPath)).toBe(OLD_BINARY);
  });

  it('asks for --repo when no checkout is known', async () => {
    const { run } = await setup({ sourceDir: null });

    const code = await run();

    expect(code).toBe(EXIT.refused);
    expect(globals.errs.join('\n')).toContain('--repo');
  });

  it('rejects a path that is not a Genba checkout', async () => {
    const { run } = await setup();

    const code = await run('--repo', plainDir());

    expect(code).toBe(EXIT.refused);
    expect(globals.errs.join('\n')).toContain('not a Genba checkout');
  });

  it('reads the checkout from --repo before GENBA_REPO', async () => {
    const flag = plainDir();
    const env = plainDir();
    process.env[REPO_ENV] = env;
    const { run } = await setup({ sourceDir: null });

    await run('--repo', flag);

    const errors = globals.errs.join('\n');
    expect(errors).toContain(flag);
    expect(errors).not.toContain(env);
  });

  it('reads the checkout from GENBA_REPO when --repo is absent', async () => {
    const env = plainDir();
    process.env[REPO_ENV] = env;
    const { run } = await setup({ sourceDir: null });

    await run();

    expect(globals.errs.join('\n')).toContain(env);
  });

  it('treats an empty --repo as unset', async () => {
    const env = plainDir();
    process.env[REPO_ENV] = env;
    const { run } = await setup({ sourceDir: null });

    await run('--repo', '');

    expect(globals.errs.join('\n')).toContain(env);
  });

  it('treats an empty GENBA_REPO as unset and uses the embedded checkout', async () => {
    const embedded = plainDir();
    process.env[REPO_ENV] = '';
    const { run } = await setup({ sourceDir: embedded });

    await run();

    expect(globals.errs.join('\n')).toContain(embedded);
  });

  it('refuses a checkout with uncommitted changes before pulling', async () => {
    const { run, calls, binaryPath } = await setup({ status: ' M README.md' });

    const code = await run('--no-restart');

    expect(code).toBe(EXIT.refused);
    expect(globals.errs.join('\n')).toContain('uncommitted changes');
    expect(calls).not.toContain('git pull --ff-only');
    expect(readBinary(binaryPath)).toBe(OLD_BINARY);
  });

  it('refuses a checkout that is not on main unless forced', async () => {
    const { run, calls, binaryPath } = await setup({ branch: 'feature/x' });

    const code = await run('--no-restart');

    expect(code).toBe(EXIT.refused);
    expect(globals.errs.join('\n')).toContain('not main');
    expect(calls).not.toContain('git pull --ff-only');
    expect(readBinary(binaryPath)).toBe(OLD_BINARY);
  });

  it('updates a checkout off main when forced', async () => {
    const { run, binaryPath } = await setup({ branch: 'feature/x' });

    const code = await run('--force', '--no-restart');

    expect(code).toBe(EXIT.ok);
    expect(globals.outs.join('\n')).toContain('genba updated');
    expect(readBinary(binaryPath)).toBe(NEW_BINARY);
  });

  it('reports up to date when HEAD is the commit already built', async () => {
    const { run, calls, binaryPath } = await setup({ head: OLD_COMMIT });

    const code = await run('--no-restart');

    expect(code).toBe(EXIT.ok);
    expect(globals.outs).toEqual([
      `genba is already up to date (${OLD_COMMIT.slice(0, 7)})`,
    ]);
    expect(calls.some((call) => call.startsWith('bun'))).toBe(false);
    expect(readBinary(binaryPath)).toBe(OLD_BINARY);
  });

  it('rebuilds an up-to-date binary when forced', async () => {
    const { run, binaryPath } = await setup({ head: OLD_COMMIT });

    await run('--force', '--no-restart');

    expect(readBinary(binaryPath)).toBe(NEW_BINARY);
  });

  it('pulls, installs, builds and replaces the binary', async () => {
    const { run, calls, binaryPath } = await setup();

    const code = await run('--no-restart');

    expect(code).toBe(EXIT.ok);
    expect(calls).toEqual([
      'git status --porcelain',
      'git rev-parse --abbrev-ref HEAD',
      'git pull --ff-only',
      'git rev-parse HEAD',
      'bun install --frozen-lockfile',
      'bun run build',
    ]);
    expect(readBinary(binaryPath)).toBe(NEW_BINARY);
    if (process.platform !== 'win32') {
      expect(statSync(binaryPath).mode & 0o777).toBe(0o755);
    }
    expect(existsSync(`${binaryPath}.new`)).toBe(false);
  });

  it('keeps the old binary when the pull fails', async () => {
    const { run, calls, binaryPath } = await setup({ pullFails: true });

    const code = await run('--no-restart');

    expect(code).toBe(EXIT.refused);
    expect(globals.errs.join('\n')).toContain(
      'git pull --ff-only failed: Not possible',
    );
    expect(calls.some((call) => call.startsWith('bun'))).toBe(false);
    expect(readBinary(binaryPath)).toBe(OLD_BINARY);
  });

  it('keeps the old binary when the install fails', async () => {
    const { run, binaryPath } = await setup({ installFails: true });

    const code = await run('--no-restart');

    expect(code).toBe(EXIT.refused);
    expect(globals.errs.join('\n')).toContain(
      'bun install --frozen-lockfile failed: lockfile is out of date',
    );
    expect(readBinary(binaryPath)).toBe(OLD_BINARY);
  });

  it('keeps the old binary when the build fails', async () => {
    const { run, binaryPath } = await setup({ buildFails: true });

    const code = await run('--no-restart');

    expect(code).toBe(EXIT.refused);
    expect(globals.errs.join('\n')).toContain('bun run build failed');
    expect(readBinary(binaryPath)).toBe(OLD_BINARY);
    expect(existsSync(`${binaryPath}.new`)).toBe(false);
  });

  it('restarts an idle daemon with the same cell count', async () => {
    const { run, binaryPath, fake } = await setup({
      daemon: { cells: [idle('cell-1')], desired: 3 },
    });

    const code = await run();

    expect(code).toBe(EXIT.ok);
    expect(readBinary(binaryPath)).toBe(NEW_BINARY);
    expect(fake.requests).toContain('POST /shutdown null');
    expect(fake.requests).toContain('POST /cells/scale {"count":3}');
    expect(fake.cells).toHaveLength(3);
    expect(globals.outs.join('\n')).toContain('genba restarted with 3 cell(s)');
  }, 20_000);

  it('names the stop command when the old daemon does not exit', async () => {
    const { run, binaryPath, fake } = await setup({
      daemon: { cells: [idle('cell-1')], desired: 3, stuck: true },
    });

    const code = await run();

    expect(code).toBe(EXIT.refused);
    expect(globals.errs.join('\n')).toMatch(
      /daemon 4242 did not exit[\s\S]*binary updated, daemon still runs the previous binary[\s\S]*genba stop && genba start/,
    );
    expect(readBinary(binaryPath)).toBe(NEW_BINARY);
    expect(fake.requests).not.toContain('POST /cells/scale {"count":3}');
  }, 20_000);

  it('names the start command when the daemon does not start again', async () => {
    const { run, binaryPath } = await setup({
      daemon: { cells: [idle('cell-1')], desired: 3, startFails: true },
    });

    const code = await run();

    expect(code).toBe(EXIT.refused);
    expect(globals.errs.join('\n')).toMatch(
      /the genba daemon did not start[\s\S]*binary updated, daemon stopped[\s\S]*genba start 3/,
    );
    expect(readBinary(binaryPath)).toBe(NEW_BINARY);
  });

  it('names the scale command when the cell count cannot be restored', async () => {
    const { run, binaryPath, fake } = await setup({
      daemon: { cells: [idle('cell-1')], desired: 3, scaleFails: true },
    });

    const code = await run();

    expect(code).toBe(EXIT.refused);
    expect(globals.errs.join('\n')).toMatch(
      /scale refused[\s\S]*binary updated, daemon running[\s\S]*genba scale 3/,
    );
    expect(readBinary(binaryPath)).toBe(NEW_BINARY);
    expect(fake.requests).toContain('POST /cells/scale {"count":3}');
  });

  it('treats a rerun after a failed scale as up to date and leaves the daemon as is', async () => {
    const { run, deps, fake } = await setup({
      daemon: { cells: [idle('cell-1')], desired: 3, scaleFails: true },
    });

    const first = await run();
    const requestsAfterFirstRun = [...fake.requests];
    deps.buildCommit = NEW_COMMIT;
    globals.outs = [];
    const second = await run();

    expect(first).toBe(EXIT.refused);
    expect(globals.errs.join('\n')).toContain('genba scale 3');
    expect(second).toBe(EXIT.ok);
    expect(globals.outs.join('\n')).toContain('already up to date');
    expect(fake.requests).toEqual(requestsAfterFirstRun);
  });

  it('names genba doctor when another repo daemon holds the port', async () => {
    const { run, binaryPath, fake } = await setup({
      daemon: {
        cells: [idle('cell-1')],
        desired: 3,
        repoRoot: plainDir(),
      },
    });

    const code = await run();

    expect(code).toBe(EXIT.refused);
    expect(globals.errs.join('\n')).toContain(
      'another genba daemon holds port',
    );
    expect(globals.errs.join('\n')).toContain(
      'binary updated, daemon state unknown: run `genba doctor`',
    );
    expect(readBinary(binaryPath)).toBe(NEW_BINARY);
    expect(fake.requests).toEqual([]);
  });

  it('keeps a busy daemon running and names its active cells', async () => {
    const { run, binaryPath, fake } = await setup({
      daemon: { cells: [busy('cell-2')], desired: 3 },
    });

    const code = await run();

    expect(code).toBe(EXIT.ok);
    expect(readBinary(binaryPath)).toBe(NEW_BINARY);
    expect(fake.requests).toEqual([]);
    expect(globals.errs.join('\n')).toContain('cell-2');
    expect(globals.errs.join('\n')).toContain('genba stop && genba start');
  });

  it('restarts a busy daemon when forced', async () => {
    const { run, fake } = await setup({
      daemon: { cells: [busy('cell-2')], desired: 3 },
    });

    await run('--force');

    expect(fake.requests).toContain('POST /shutdown null');
    expect(fake.requests).toContain('POST /cells/scale {"count":3}');
  }, 20_000);

  it('leaves a running daemon alone with --no-restart', async () => {
    const { run, binaryPath, fake } = await setup({
      daemon: { cells: [idle('cell-1')], desired: 3 },
    });

    const code = await run('--no-restart');

    expect(code).toBe(EXIT.ok);
    expect(readBinary(binaryPath)).toBe(NEW_BINARY);
    expect(fake.requests).toEqual([]);
    expect(globals.outs.join('\n')).toContain('genba stop && genba start');
  });

  it('lists the update command in --help', async () => {
    const { deps } = await setup();

    const code = await runCli(['--help'], deps);

    expect(code).toBe(EXIT.ok);
    expect(globals.outs.join('\n')).toContain(
      'update [--repo <path>] [--force] [--no-restart]',
    );
  });
});
