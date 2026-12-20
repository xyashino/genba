import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PrCheck } from '@repo/cell/domain/ci';
import type { ForgePort } from '@repo/cell/probes';
import { DEFAULT_BUILTIN } from '@repo/line/manifest';
import { createNodeFs } from '@repo/host/fs/node-fs';
import { createProcessAdapter } from '@repo/host/process/spawn';
import { runChecks } from '../cli/commands/checks.ts';
import type { CliDeps } from '../cli/context.ts';
import { EXIT } from '../domain/exit-codes.ts';

const daemon = vi.hoisted(() => ({ orders: [] as object[] }));

vi.mock('../cli/daemon-link.ts', () => ({
  requireDaemon: async () => ({
    api: {
      request: async () => ({
        code: 200,
        items: daemon.orders.map((order) => ({ ...order, waitingOn: null })),
        nextCursor: null,
      }),
    },
    health: {
      code: 200,
      repoRoot: '',
      pid: 1,
      desired: 0,
      crashLoop: false,
      cells: [],
    },
  }),
}));

const tempDirs: string[] = [];

const makeRepo = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'genba-checks-'));
  tempDirs.push(dir);
  mkdirSync(join(dir, '.genba'), { recursive: true });
  writeFileSync(
    join(dir, '.genba/config.json'),
    JSON.stringify({ project: 'demo', builtin: DEFAULT_BUILTIN }),
  );
  return dir;
};

const orderOf = (
  slug: string,
  overrides: { status?: string; prNumber?: number | null } = {},
) => {
  const prNumber = overrides.prNumber ?? null;
  return {
    id: `id-${slug}`,
    slug,
    title: `Task ${slug}`,
    body: '',
    line: 'standard',
    type: null,
    priority: 'medium',
    status: overrides.status ?? 'delivered',
    parentSlug: null,
    planId: null,
    prUrl:
      prNumber === null ? null : `https://github.com/acme/app/pull/${prNumber}`,
    prNumber,
    prOutcome: null,
    createdAt: '2026-11-30T10:00:00.000Z',
    updatedAt: '2026-11-30T10:00:00.000Z',
    startedAt: null,
    deliveredAt: null,
    mergedAt: null,
  };
};

const forgeWith = (checks: Record<number, PrCheck[] | Error>): ForgePort => ({
  publishPr: async () => {
    throw new Error('not used');
  },
  upsertAndonIssue: async () => {
    throw new Error('not used');
  },
  getPrStatus: async () => 'open',
  getPrInfo: async () => {
    throw new Error('not used');
  },
  getPrChecks: async (_cwd, prNumber) => {
    const result = checks[prNumber];
    if (result instanceof Error) throw result;
    return result ?? [];
  },
  checkAuth: async () => true,
});

const depsOf = (
  repo: string,
  forge: ForgePort,
  outputs: string[],
): CliDeps => ({
  cwd: repo,
  port: 7072,
  selfCommand: ['genba'],
  buildCommit: null,
  sourceDir: null,
  binaryPath: process.execPath,
  fs: createNodeFs(),
  readTextIfPresent: () => undefined,
  git: {} as CliDeps['git'],
  process: {
    ...createProcessAdapter(),
    run: async (_cmd, args) => {
      if (args.includes('--git-common-dir')) {
        return { exitCode: 0, stdout: `${join(repo, '.git')}\n`, stderr: '' };
      }
      return { exitCode: 0, stdout: '', stderr: '' };
    },
  },
  catalog: {} as CliDeps['catalog'],
  forgeOf: () => forge,
  out: (line) => outputs.push(line),
  err: vi.fn(),
});

afterEach(() => {
  daemon.orders = [];
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('genba checks', () => {
  it('prints one JSON row per delivered PR and skips orders without one', async () => {
    daemon.orders = [
      orderOf('passes', { prNumber: 11 }),
      orderOf('fails', { prNumber: 12 }),
      orderOf('waits', { prNumber: 13 }),
      orderOf('bare'),
      orderOf('running', { status: 'running', prNumber: 14 }),
    ];
    const outputs: string[] = [];
    const forge = forgeWith({
      11: [{ name: 'build', outcome: 'passing' }],
      12: [{ name: 'lint', outcome: 'failing' }],
      13: [{ name: 'e2e', outcome: 'pending' }],
    });

    const code = await runChecks(depsOf(makeRepo(), forge, outputs), {
      json: true,
    });

    expect(code).toBe(EXIT.refused);
    expect(JSON.parse(outputs[0]!)).toEqual([
      {
        slug: 'passes',
        prUrl: 'https://github.com/acme/app/pull/11',
        state: 'passing',
        failed: [],
        error: null,
      },
      {
        slug: 'fails',
        prUrl: 'https://github.com/acme/app/pull/12',
        state: 'failing',
        failed: ['lint'],
        error: null,
      },
      {
        slug: 'waits',
        prUrl: 'https://github.com/acme/app/pull/13',
        state: 'pending',
        failed: [],
        error: null,
      },
    ]);
  });

  it('names the failed checks of a failing PR', async () => {
    daemon.orders = [orderOf('fails', { prNumber: 12 })];
    const outputs: string[] = [];
    const forge = forgeWith({
      12: [
        { name: 'lint', outcome: 'failing' },
        { name: 'e2e', outcome: 'failing' },
        { name: 'build', outcome: 'passing' },
      ],
    });

    await runChecks(depsOf(makeRepo(), forge, outputs), { json: false });

    expect(outputs[0]).toMatch(
      /fails\s+https:\/\/\S+\/pull\/12\s+failing\s+lint, e2e/,
    );
  });

  it('exits zero when no PR is failing or unreadable', async () => {
    daemon.orders = [
      orderOf('passes', { prNumber: 11 }),
      orderOf('none', { prNumber: 12 }),
      orderOf('waits', { prNumber: 13 }),
    ];
    const forge = forgeWith({
      11: [{ name: 'build', outcome: 'passing' }],
      13: [{ name: 'e2e', outcome: 'pending' }],
    });

    const code = await runChecks(depsOf(makeRepo(), forge, []), {
      json: false,
    });

    expect(code).toBe(EXIT.ok);
  });

  it('still prints the other rows when one PR lookup fails, and exits non-zero', async () => {
    daemon.orders = [
      orderOf('broken', { prNumber: 11 }),
      orderOf('passes', { prNumber: 12 }),
    ];
    const outputs: string[] = [];
    const forge = forgeWith({
      11: new Error('gh pr view failed: HTTP 502'),
      12: [{ name: 'build', outcome: 'passing' }],
    });

    const code = await runChecks(depsOf(makeRepo(), forge, outputs), {
      json: false,
    });

    expect(code).toBe(EXIT.refused);
    expect(outputs[0]).toMatch(
      /broken\s+\S+\/pull\/11\s+unknown\s+gh pr view failed: HTTP 502/,
    );
    expect(outputs[0]).toMatch(/passes\s+\S+\/pull\/12\s+passing/);
  });

  it('says so when no delivered order has a PR', async () => {
    daemon.orders = [orderOf('bare'), orderOf('queued', { status: 'queued' })];
    const outputs: string[] = [];

    const code = await runChecks(depsOf(makeRepo(), forgeWith({}), outputs), {
      json: false,
    });

    expect(code).toBe(EXIT.ok);
    expect(outputs).toEqual(['no delivered PRs']);
  });
});
