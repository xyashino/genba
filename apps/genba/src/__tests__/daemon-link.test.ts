import { execFileSync, spawn } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createGitAdapter } from '@repo/cell/probes';
import { startFactory } from '@repo/factory/start';
import { createNodeFs } from '@repo/host/fs/node-fs';
import { createProcessAdapter } from '@repo/host/process/spawn';
import {
  ADDR_FILE,
  CLI_TOKEN_FILE,
  DATA_DIR,
  PORT_ENV,
  daemonUrlOf,
} from '@repo/line/runtime-paths';
import { stateDirOf } from '@repo/line/state-dir';
import { afterEach, describe, expect, it } from 'vitest';
import type { CliDeps } from '../cli/context.ts';
import {
  PortConflictError,
  ensureDaemon,
  findDaemon,
} from '../cli/daemon-link.ts';

const TOKEN = 'daemon-test-token';
const tempDirs: string[] = [];
const activeStops: (() => Promise<void>)[] = [];

const makeGitRepo = (): string => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'genba-daemon-link-')));
  tempDirs.push(dir);
  execFileSync('git', ['init', '-b', 'main'], { cwd: dir, stdio: 'pipe' });
  mkdirSync(stateDirOf(dir), { recursive: true });
  return dir;
};

const makeDeps = (cwd: string, overrides: Partial<CliDeps> = {}): CliDeps => {
  const processes = createProcessAdapter();
  return {
    cwd,
    port: null,
    selfCommand: [],
    version: null,
    buildCommit: null,
    sourceDir: null,
    binaryPath: 'genba',
    fs: createNodeFs(),
    readTextIfPresent: () => undefined,
    git: createGitAdapter(processes),
    process: processes,
    catalog: {} as CliDeps['catalog'],
    forgeOf: () => {
      throw new Error('unused');
    },
    out: () => undefined,
    err: () => undefined,
    realpath: realpathSync,
    ...overrides,
  };
};

const startStubDaemon = (repoRoot: string, token = TOKEN) => {
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: (request) => {
      if (request.headers.get('authorization') !== `Bearer ${token}`) {
        return new Response('unauthorized', { status: 401 });
      }
      return Response.json({
        code: 200,
        pid: process.pid,
        repoRoot,
        desired: 0,
        crashLoop: false,
        cells: [],
      });
    },
  });
  const port = server.port!;
  activeStops.push(async () => {
    await server.stop(true);
  });
  return { server, port, url: daemonUrlOf(port) };
};

const freePort = async (): Promise<number> => {
  const probe = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: () => new Response('ok'),
  });
  const port = probe.port!;
  await probe.stop(true);
  return port;
};

const waitForFile = async (path: string, timeoutMs = 5_000): Promise<void> => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (existsSync(path)) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`timed out waiting for ${path}`);
};

const stopFactoryAt = async (url: string, token: string): Promise<void> => {
  const res = await fetch(`${url}/api/v1/shutdown`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error(`shutdown failed with ${res.status}`);
};

afterEach(async () => {
  while (activeStops.length > 0) {
    const stop = activeStops.pop();
    if (stop !== undefined) await stop();
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  }
});

describe('daemon-link auto-port discovery', () => {
  it('discovers a running daemon via addr file when port is null', async () => {
    const repo = makeGitRepo();
    const stateDir = stateDirOf(repo);
    const { url } = startStubDaemon(repo);
    writeFileSync(join(stateDir, CLI_TOKEN_FILE), TOKEN);
    writeFileSync(join(stateDir, ADDR_FILE), `${url}\n`);

    const link = await findDaemon(makeDeps(repo));

    expect(link).not.toBeNull();
    expect(link?.url).toBe(url);
    expect(link?.health.repoRoot).toBe(repo);
  });

  it('returns null when addr file is missing or malformed', async () => {
    const repo = makeGitRepo();
    const stateDir = stateDirOf(repo);
    writeFileSync(join(stateDir, CLI_TOKEN_FILE), TOKEN);

    expect(await findDaemon(makeDeps(repo))).toBeNull();

    for (const bad of [
      '',
      'not-a-url',
      'http://example.com:7072',
      'http://127.0.0.1:99999',
    ]) {
      writeFileSync(join(stateDir, ADDR_FILE), bad);
      expect(await findDaemon(makeDeps(repo))).toBeNull();
    }
  });

  it('treats a stale addr pointing at a closed port as null and lets ensureDaemon rewrite it', async () => {
    const repo = makeGitRepo();
    const stateDir = stateDirOf(repo);
    const closedPort = await freePort();
    writeFileSync(join(stateDir, CLI_TOKEN_FILE), TOKEN);
    writeFileSync(join(stateDir, ADDR_FILE), daemonUrlOf(closedPort));

    expect(await findDaemon(makeDeps(repo))).toBeNull();

    const { url: freshUrl } = startStubDaemon(repo);
    const deps = makeDeps(repo, {
      process: {
        ...createProcessAdapter(),
        spawnDetached: async () => {
          writeFileSync(join(stateDir, ADDR_FILE), freshUrl);
          return process.pid;
        },
        isAlive: () => true,
      },
    });

    const link = await ensureDaemon(deps);

    expect(link.url).toBe(freshUrl);
    expect(readFileSync(join(stateDir, ADDR_FILE), 'utf8')).toBe(freshUrl);
  });

  it('throws PortConflictError when addr points to a daemon serving another repo', async () => {
    const repo = makeGitRepo();
    const otherRepo = makeGitRepo();
    const stateDir = stateDirOf(repo);
    const { url } = startStubDaemon(otherRepo);
    writeFileSync(join(stateDir, CLI_TOKEN_FILE), TOKEN);
    writeFileSync(join(stateDir, ADDR_FILE), url);

    await expect(findDaemon(makeDeps(repo))).rejects.toBeInstanceOf(
      PortConflictError,
    );
  });

  it('prefers explicit port over addr file', async () => {
    const repo = makeGitRepo();
    const stateDir = stateDirOf(repo);
    const explicit = startStubDaemon(repo);
    const closedPort = await freePort();
    writeFileSync(join(stateDir, CLI_TOKEN_FILE), TOKEN);
    writeFileSync(join(stateDir, ADDR_FILE), daemonUrlOf(closedPort));

    const link = await findDaemon(makeDeps(repo, { port: explicit.port }));

    expect(link?.url).toBe(explicit.url);
  });
});

describe('factory auto-port startup and shutdown', () => {
  it('binds distinct ports per repo, writes mode 0600 addr files, and removes them on shutdown', async () => {
    const repoA = makeGitRepo();
    const repoB = makeGitRepo();
    const stateA = stateDirOf(repoA);
    const stateB = stateDirOf(repoB);
    const savedPort = process.env[PORT_ENV];
    delete process.env[PORT_ENV];

    try {
      const doneA = startFactory({
        repoRoot: repoA,
        selfCommand: ['bun', '--version'],
        cellVerb: '__cell',
      });
      const doneB = startFactory({
        repoRoot: repoB,
        selfCommand: ['bun', '--version'],
        cellVerb: '__cell',
      });
      await Promise.all([
        waitForFile(join(stateA, ADDR_FILE)),
        waitForFile(join(stateB, ADDR_FILE)),
      ]);

      const urlA = readFileSync(join(stateA, ADDR_FILE), 'utf8').trim();
      const urlB = readFileSync(join(stateB, ADDR_FILE), 'utf8').trim();
      const tokenA = readFileSync(join(stateA, CLI_TOKEN_FILE), 'utf8').trim();
      const tokenB = readFileSync(join(stateB, CLI_TOKEN_FILE), 'utf8').trim();
      activeStops.push(async () => {
        if (existsSync(join(stateA, ADDR_FILE)))
          await stopFactoryAt(urlA, tokenA);
        if (existsSync(join(stateB, ADDR_FILE)))
          await stopFactoryAt(urlB, tokenB);
        await Promise.all([doneA, doneB]);
      });

      expect(urlA).not.toBe(urlB);
      expect(statSync(join(stateA, ADDR_FILE)).mode & 0o777).toBe(0o600);
      expect(statSync(join(stateB, ADDR_FILE)).mode & 0o777).toBe(0o600);

      const linkA = await findDaemon(makeDeps(repoA));
      const linkB = await findDaemon(makeDeps(repoB));
      expect(linkA?.url).toBe(urlA);
      expect(linkB?.url).toBe(urlB);

      await stopFactoryAt(urlA, tokenA);
      await stopFactoryAt(urlB, tokenB);
      expect(await doneA).toBe(0);
      expect(await doneB).toBe(0);
      expect(existsSync(join(stateA, ADDR_FILE))).toBe(false);
      expect(existsSync(join(stateB, ADDR_FILE))).toBe(false);
    } finally {
      if (savedPort === undefined) delete process.env[PORT_ENV];
      else process.env[PORT_ENV] = savedPort;
    }
  });

  it('reclaims a stale daemon.pid held by an unrelated live process', async () => {
    const repo = makeGitRepo();
    const stateDir = stateDirOf(repo);
    const dataDir = join(repo, DATA_DIR);
    const unrelated = spawn(
      process.execPath,
      ['-e', 'setInterval(() => {}, 1000)'],
      {
        stdio: 'ignore',
      },
    );
    activeStops.push(async () => {
      unrelated.kill('SIGKILL');
    });
    mkdirSync(dataDir, { recursive: true });
    writeFileSync(join(dataDir, 'daemon.pid'), `${unrelated.pid}\n`);

    const done = startFactory({
      repoRoot: repo,
      selfCommand: ['bun', '--version'],
      cellVerb: '__cell',
    });
    await waitForFile(join(stateDir, ADDR_FILE));

    const url = readFileSync(join(stateDir, ADDR_FILE), 'utf8').trim();
    const token = readFileSync(join(stateDir, CLI_TOKEN_FILE), 'utf8').trim();
    activeStops.push(async () => {
      if (existsSync(join(stateDir, ADDR_FILE)))
        await stopFactoryAt(url, token);
      await done;
    });

    const link = await findDaemon(makeDeps(repo));
    expect(link?.url).toBe(url);

    await stopFactoryAt(url, token);
    expect(await done).toBe(0);
  });
});
