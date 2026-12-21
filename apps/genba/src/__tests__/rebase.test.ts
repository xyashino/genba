import { execFileSync } from 'node:child_process';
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
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { OrderStatus } from '@repo/contracts/enums';
import type { WorkOrder } from '@repo/contracts/orders.contract';
import type { ForgePort, PrInfo } from '@repo/cell/ports/forge.port';
import { createGitAdapter, createRunnerCatalog } from '@repo/cell/probes';
import { createNodeFs } from '@repo/host/fs/node-fs';
import { createProcessAdapter } from '@repo/host/process/spawn';
import { CLI_TOKEN_FILE } from '@repo/line/runtime-paths';
import { stateDirOf } from '@repo/line/state-dir';
import { readFileSync, existsSync } from 'node:fs';
import type { CliDeps } from '../cli/context.ts';
import { EXIT } from '../domain/exit-codes.ts';
import * as standaloneMain from '../standalone/main.ts';
import { runRebase } from '../standalone/rebase.ts';

vi.mock('../standalone/main.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof standaloneMain>();
  return {
    ...actual,
    runOrderOnce: vi.fn(actual.runOrderOnce),
  };
});

const TOKEN = 'cli-token';
const tempDirs: string[] = [];
const servers: Server[] = [];

const gitExec = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

const makeRepoWithOrigin = (options?: {
  withRebaseLine?: boolean;
  verify?: string[];
  withRebaserOperator?: boolean;
  herdr?: false | 'core';
}): { root: string; origin: string } => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'genba-rebase-')));
  tempDirs.push(base);
  const origin = join(base, 'origin.git');
  const root = join(base, 'repo');

  execFileSync('git', ['init', '--bare', '-b', 'main', origin]);
  mkdirSync(root);
  gitExec(root, 'init', '-b', 'main');
  gitExec(root, 'config', 'user.name', 'genba test');
  gitExec(root, 'config', 'user.email', 'genba-test@example.invalid');
  writeFileSync(join(root, 'app.txt'), 'line1\nline2\n');
  gitExec(root, 'add', '--all');
  gitExec(root, 'commit', '-m', 'chore(repo): init');
  gitExec(root, 'remote', 'add', 'origin', origin);
  gitExec(root, 'push', '-u', 'origin', 'main');

  mkdirSync(join(root, '.genba/lines'), { recursive: true });
  const verify = options?.verify ?? ['true'];
  const operators: Record<string, unknown> = {
    builder: { profile: 'builder', runner: 'claude', permission: 'write' },
  };
  if (options?.withRebaserOperator !== false) {
    operators['rebaser'] = {
      profile: 'rebaser',
      runner: 'claude',
      permission: 'write',
    };
  }
  writeFileSync(
    join(root, '.genba/config.json'),
    JSON.stringify({
      project: 'demo',
      ...(options?.herdr === undefined ? {} : { herdr: options.herdr }),
      operators,
      defaults: { line: 'standard' },
    }),
  );
  writeFileSync(
    join(root, '.genba/lines/standard.yml'),
    [
      'name: standard',
      'description: Standard line',
      'stations:',
      '  - id: build',
      '    kind: operator',
      '    operator: builder',
      '  - id: quality-gate',
      '    kind: inspection',
      `    exec: [${verify.map((v) => JSON.stringify(v)).join(', ')}]`,
      'deliver:',
      '  report: build.report',
      '  to: new-pr',
    ].join('\n'),
  );
  if (options?.withRebaseLine) {
    writeFileSync(
      join(root, '.genba/lines/rebase.yml'),
      [
        'name: rebase',
        'description: Rebase line',
        'stations:',
        '  - id: rebase',
        '    kind: operator',
        '    operator: rebaser',
        '  - id: quality-gate',
        '    kind: inspection',
        `    exec: [${verify.map((v) => JSON.stringify(v)).join(', ')}]`,
        'deliver:',
        '  report: rebase.report',
        '  to: branch',
        '  requireAdr: false',
      ].join('\n'),
    );
  }
  mkdirSync(stateDirOf(root), { recursive: true });
  writeFileSync(join(stateDirOf(root), CLI_TOKEN_FILE), TOKEN);
  return { root, origin };
};

const createRemotePrBranch = (
  origin: string,
  baseDir: string,
  branch: string,
  file: string,
  content: string,
  advanceMain?: { file: string; content: string },
): string => {
  const scratch = join(baseDir, `scratch-${branch.replaceAll('/', '-')}`);
  execFileSync('git', ['clone', origin, scratch]);
  gitExec(scratch, 'config', 'user.name', 'genba test');
  gitExec(scratch, 'config', 'user.email', 'genba-test@example.invalid');
  gitExec(scratch, 'checkout', '-b', branch);
  writeFileSync(join(scratch, file), content);
  gitExec(scratch, 'add', '--all');
  gitExec(scratch, 'commit', '-m', `feat: ${branch}`);
  gitExec(scratch, 'push', '-u', 'origin', branch);
  const headSha = gitExec(scratch, 'rev-parse', 'HEAD');

  if (advanceMain !== undefined) {
    gitExec(scratch, 'checkout', 'main');
    writeFileSync(join(scratch, advanceMain.file), advanceMain.content);
    gitExec(scratch, 'add', '--all');
    gitExec(scratch, 'commit', '-m', 'chore: advance main');
    gitExec(scratch, 'push', 'origin', 'main');
  }
  rmSync(scratch, { recursive: true, force: true });
  return headSha;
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

const startDaemon = async (repo: string, orders: WorkOrder[]) => {
  const server = createServer(async (request: IncomingMessage, response) => {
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
    return reply(404, { type: 'not_found', message: 'no route' });
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return (server.address() as AddressInfo).port;
};

const makeDeps = (
  root: string,
  port: number,
  forge: ForgePort,
  options?: {
    herdrRunning?: boolean;
    out?: string[];
    err?: string[];
  },
): CliDeps => {
  const baseProcess = createProcessAdapter();
  const fs = createNodeFs();
  const git = createGitAdapter(baseProcess);
  const out = options?.out ?? [];
  const err = options?.err ?? [];
  return {
    cwd: root,
    port,
    selfCommand: ['genba'],
    buildCommit: null,
    sourceDir: null,
    binaryPath: 'genba',
    fs,
    readTextIfPresent: (path) =>
      existsSync(path) ? readFileSync(path, 'utf8') : undefined,
    git,
    process: {
      ...baseProcess,
      run: async (command, args, cwd, env) => {
        if (command === 'hc' && args[0] === 'server') {
          return options?.herdrRunning
            ? {
                exitCode: 0,
                stdout: JSON.stringify({
                  core: { id: 'core-1', name: 'local' },
                  pid: 1234,
                }),
                stderr: '',
              }
            : { exitCode: 1, stdout: '', stderr: 'not running' };
        }
        return baseProcess.run(command, args, cwd, env);
      },
    },
    catalog: createRunnerCatalog(),
    forgeOf: () => forge,
    out: (text) => out.push(text),
    err: (text) => err.push(text),
  };
};

const stubForge = (prs: Record<number, PrInfo>): ForgePort => ({
  publishPr: async () => {
    throw new Error('unused');
  },
  upsertAndonIssue: async () => {
    throw new Error('unused');
  },
  getPrStatus: async (_cwd, prNumber) => prs[prNumber]!.state,
  getPrInfo: async (_cwd, prNumber) => prs[prNumber]!,
  getPrChecks: async () => [],
  checkAuth: async () => true,
});

afterEach(async () => {
  vi.clearAllMocks();
  for (const server of servers.splice(0)) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  }
});

describe('genba rebase', () => {
  it('rebases a single slug target via clean fast-path without invoking an agent', async () => {
    const { root, origin } = makeRepoWithOrigin({ withRebaseLine: true });
    const headSha = createRemotePrBranch(
      origin,
      join(root, '..'),
      'genba/feat-login',
      'login.txt',
      'login\n',
      { file: 'other.txt', content: 'main advance\n' },
    );
    const port = await startDaemon(root, [
      orderOf('feat-login', 'delivered', 42),
    ]);
    const out: string[] = [];
    const deps = makeDeps(
      root,
      port,
      stubForge({
        42: {
          number: 42,
          url: 'https://github.com/org/repo/pull/42',
          state: 'open',
          headBranch: 'genba/feat-login',
          baseBranch: 'main',
          headSha,
          mergeable: 'mergeable',
        },
      }),
      { out },
    );

    const code = await runRebase(deps, 'feat-login', {
      dryRun: false,
      json: true,
    });

    expect(code).toBe(EXIT.ok);
    expect(standaloneMain.runOrderOnce).not.toHaveBeenCalled();
    const report = JSON.parse(out.join(''));
    expect(report.entries).toEqual([
      expect.objectContaining({
        pr: 42,
        slug: 'feat-login',
        status: 'rebased-clean',
      }),
    ]);
    gitExec(root, 'fetch', 'origin', 'genba/feat-login', 'main');
    const newSha = gitExec(root, 'rev-parse', 'origin/genba/feat-login');
    expect(newSha).not.toBe(headSha);
    expect(existsSync(join(root, '.worktrees', 'rebase-pr-42'))).toBe(false);
  });

  it('rebases a numeric PR target without requiring a running daemon', async () => {
    const { root, origin } = makeRepoWithOrigin();
    const headSha = createRemotePrBranch(
      origin,
      join(root, '..'),
      'feat/manual-pr',
      'manual.txt',
      'manual\n',
      { file: 'main-only.txt', content: 'advance\n' },
    );
    const out: string[] = [];
    const deps = makeDeps(
      root,
      1,
      stubForge({
        99: {
          number: 99,
          url: 'https://github.com/org/repo/pull/99',
          state: 'open',
          headBranch: 'feat/manual-pr',
          baseBranch: 'main',
          headSha,
          mergeable: 'mergeable',
        },
      }),
      { out },
    );

    const code = await runRebase(deps, '99', { dryRun: false, json: true });

    expect(code).toBe(EXIT.ok);
    const report = JSON.parse(out.join(''));
    expect(report.entries[0]).toMatchObject({
      pr: 99,
      branch: 'feat/manual-pr',
      status: 'rebased-clean',
    });
  });

  it('skips clean, merged, and closed PRs during multi-PR scan', async () => {
    const { root, origin } = makeRepoWithOrigin({ herdr: 'core' });
    const conflictSha = createRemotePrBranch(
      origin,
      join(root, '..'),
      'genba/conflict-pr',
      'shared.txt',
      'branch change\n',
      { file: 'shared.txt', content: 'main change\n' },
    );
    const cleanSha = createRemotePrBranch(
      origin,
      join(root, '..'),
      'genba/clean-pr',
      'clean.txt',
      'clean\n',
    );
    const port = await startDaemon(root, [
      orderOf('merged-pr', 'delivered', 10),
      orderOf('closed-pr', 'delivered', 11),
      orderOf('clean-pr', 'delivered', 12),
      orderOf('conflict-pr', 'delivered', 13),
    ]);
    vi.mocked(standaloneMain.runOrderOnce).mockResolvedValueOnce(EXIT.ok);
    const out: string[] = [];
    const deps = makeDeps(
      root,
      port,
      stubForge({
        10: {
          number: 10,
          url: 'https://github.com/org/repo/pull/10',
          state: 'merged',
          headBranch: 'genba/merged-pr',
          baseBranch: 'main',
          headSha: 'abc',
          mergeable: 'mergeable',
        },
        11: {
          number: 11,
          url: 'https://github.com/org/repo/pull/11',
          state: 'closed',
          headBranch: 'genba/closed-pr',
          baseBranch: 'main',
          headSha: 'def',
          mergeable: 'mergeable',
        },
        12: {
          number: 12,
          url: 'https://github.com/org/repo/pull/12',
          state: 'open',
          headBranch: 'genba/clean-pr',
          baseBranch: 'main',
          headSha: cleanSha,
          mergeable: 'mergeable',
        },
        13: {
          number: 13,
          url: 'https://github.com/org/repo/pull/13',
          state: 'open',
          headBranch: 'genba/conflict-pr',
          baseBranch: 'main',
          headSha: conflictSha,
          mergeable: 'conflicting',
        },
      }),
      { out, herdrRunning: true },
    );

    const code = await runRebase(deps, undefined, {
      dryRun: false,
      json: true,
    });

    expect(code).toBe(EXIT.ok);
    const report = JSON.parse(out.join(''));
    expect(report.entries).toEqual([
      expect.objectContaining({ pr: 10, status: 'skipped' }),
      expect.objectContaining({ pr: 11, status: 'skipped' }),
      expect.objectContaining({ pr: 12, status: 'skipped' }),
      expect.objectContaining({ pr: 13, status: 'rebased-agent' }),
    ]);
    expect(standaloneMain.runOrderOnce).toHaveBeenCalledTimes(1);
    const [, syntheticOrder, onceOpts] = vi.mocked(standaloneMain.runOrderOnce)
      .mock.calls[0]!;
    expect(syntheticOrder.slug).toBe('rebase-pr-13');
    expect(syntheticOrder.body).toContain('shared.txt');
    expect(onceOpts).toMatchObject({
      deliver: true,
      baseRef: 'main',
      branch: 'genba/conflict-pr',
      replacesSha: conflictSha,
      skipOrderRemoval: true,
      allowExistingBranch: true,
      herdr: 'core',
    });
    expect(onceOpts?.fallbackLine?.name).toBe('rebase');
  });

  it('reports dry-run results without fetching, creating worktrees, or pushing', async () => {
    const { root } = makeRepoWithOrigin();
    const port = await startDaemon(root, [
      orderOf('clean-pr', 'delivered', 20),
      orderOf('conflict-pr', 'delivered', 21),
    ]);
    const out: string[] = [];
    const deps = makeDeps(
      root,
      port,
      stubForge({
        20: {
          number: 20,
          url: 'https://github.com/org/repo/pull/20',
          state: 'open',
          headBranch: 'genba/clean-pr',
          baseBranch: 'main',
          headSha: 'aaa',
          mergeable: 'mergeable',
        },
        21: {
          number: 21,
          url: 'https://github.com/org/repo/pull/21',
          state: 'open',
          headBranch: 'genba/conflict-pr',
          baseBranch: 'main',
          headSha: 'bbb',
          mergeable: 'conflicting',
        },
      }),
      { out },
    );
    const fetchSpy = vi.spyOn(deps.git, 'fetch');
    const pushSpy = vi.spyOn(deps.git, 'push');

    const code = await runRebase(deps, undefined, { dryRun: true, json: true });

    expect(code).toBe(EXIT.ok);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(pushSpy).not.toHaveBeenCalled();
    expect(existsSync(join(root, '.worktrees'))).toBe(false);
    const report = JSON.parse(out.join(''));
    expect(report.dryRun).toBe(true);
    expect(report.entries).toEqual([
      expect.objectContaining({ pr: 20, status: 'skipped' }),
      expect.objectContaining({ pr: 21, status: 'would-rebase' }),
    ]);
  });

  it('falls back to headless with a single note when herdr server is not running', async () => {
    const { root, origin } = makeRepoWithOrigin({
      withRebaserOperator: false,
      herdr: 'core',
    });
    const conflictSha = createRemotePrBranch(
      origin,
      join(root, '..'),
      'feat/headless-conflict',
      'app.txt',
      'branch edit\n',
      { file: 'app.txt', content: 'main edit\n' },
    );
    vi.mocked(standaloneMain.runOrderOnce).mockResolvedValueOnce(EXIT.ok);
    const err: string[] = [];
    const deps = makeDeps(
      root,
      1,
      stubForge({
        55: {
          number: 55,
          url: 'https://github.com/org/repo/pull/55',
          state: 'open',
          headBranch: 'feat/headless-conflict',
          baseBranch: 'main',
          headSha: conflictSha,
          mergeable: 'conflicting',
        },
      }),
      { herdrRunning: false, err },
    );

    const code = await runRebase(deps, '55', { dryRun: false, json: false });

    expect(code).toBe(EXIT.ok);
    expect(err.join('\n')).toContain('headless');
    const [, , onceOpts] = vi.mocked(standaloneMain.runOrderOnce).mock
      .calls[0]!;
    expect(onceOpts?.herdr).toBe(false);
    expect(onceOpts?.fallbackLine?.text).toContain('rebaser');
  });

  it('recovers without pushing when quality-gate fails on clean fast-path', async () => {
    const { root, origin } = makeRepoWithOrigin({ verify: ['false'] });
    const headSha = createRemotePrBranch(
      origin,
      join(root, '..'),
      'feat/failing-gate',
      'gate.txt',
      'gate\n',
      { file: 'other.txt', content: 'advance\n' },
    );
    const deps = makeDeps(
      root,
      1,
      stubForge({
        60: {
          number: 60,
          url: 'https://github.com/org/repo/pull/60',
          state: 'open',
          headBranch: 'feat/failing-gate',
          baseBranch: 'main',
          headSha,
          mergeable: 'mergeable',
        },
      }),
    );
    const pushSpy = vi.spyOn(deps.git, 'push');

    const code = await runRebase(deps, '60', { dryRun: false, json: false });

    expect(code).toBe(EXIT.refused);
    expect(pushSpy).not.toHaveBeenCalled();
    gitExec(root, 'fetch', 'origin', 'feat/failing-gate');
    expect(gitExec(root, 'rev-parse', 'origin/feat/failing-gate')).toBe(
      headSha,
    );
    expect(existsSync(join(root, '.worktrees', 'rebase-pr-60'))).toBe(false);
  });

  it('recovers without pushing when a secret is found in clean fast-path commits', async () => {
    const { root, origin } = makeRepoWithOrigin();
    const fakeToken = ['ghp', '_1234567890abcdefghijklmnopqrstuvwxyz12'].join(
      '',
    );
    const headSha = createRemotePrBranch(
      origin,
      join(root, '..'),
      'feat/secret-pr',
      'secret.txt',
      `${fakeToken}\n`,
      { file: 'other.txt', content: 'advance\n' },
    );
    const deps = makeDeps(
      root,
      1,
      stubForge({
        61: {
          number: 61,
          url: 'https://github.com/org/repo/pull/61',
          state: 'open',
          headBranch: 'feat/secret-pr',
          baseBranch: 'main',
          headSha,
          mergeable: 'mergeable',
        },
      }),
    );
    const pushSpy = vi.spyOn(deps.git, 'push');

    const code = await runRebase(deps, '61', { dryRun: false, json: false });

    expect(code).toBe(EXIT.refused);
    expect(pushSpy).not.toHaveBeenCalled();
    gitExec(root, 'fetch', 'origin', 'feat/secret-pr');
    expect(gitExec(root, 'rev-parse', 'origin/feat/secret-pr')).toBe(headSha);
  });

  it('returns refused when push fails or conflict-path agent fails', async () => {
    const { root, origin } = makeRepoWithOrigin();
    const cleanSha = createRemotePrBranch(
      origin,
      join(root, '..'),
      'feat/push-fail',
      'push.txt',
      'push\n',
      { file: 'other.txt', content: 'advance\n' },
    );
    const conflictSha = createRemotePrBranch(
      origin,
      join(root, '..'),
      'feat/agent-fail',
      'conflict.txt',
      'branch conflict\n',
      { file: 'conflict.txt', content: 'main conflict\n' },
    );
    const deps = makeDeps(
      root,
      1,
      stubForge({
        70: {
          number: 70,
          url: 'https://github.com/org/repo/pull/70',
          state: 'open',
          headBranch: 'feat/push-fail',
          baseBranch: 'main',
          headSha: cleanSha,
          mergeable: 'mergeable',
        },
        71: {
          number: 71,
          url: 'https://github.com/org/repo/pull/71',
          state: 'open',
          headBranch: 'feat/agent-fail',
          baseBranch: 'main',
          headSha: conflictSha,
          mergeable: 'conflicting',
        },
      }),
    );
    vi.spyOn(deps.git, 'push').mockRejectedValueOnce(new Error('lease failed'));
    vi.mocked(standaloneMain.runOrderOnce).mockResolvedValueOnce(EXIT.refused);

    const pushFailCode = await runRebase(deps, '70', {
      dryRun: false,
      json: false,
    });
    const agentFailCode = await runRebase(deps, '71', {
      dryRun: false,
      json: false,
    });

    expect(pushFailCode).toBe(EXIT.refused);
    expect(agentFailCode).toBe(EXIT.refused);
  });
});
