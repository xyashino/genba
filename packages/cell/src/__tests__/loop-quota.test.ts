import { describe, expect, it, vi } from 'vitest';
import type { RunnerQuota } from '@repo/contracts/jobs.contract';
import type { FsPort, LockPort } from '@repo/host/ports/fs.port';
import { createRunnerCatalog } from '../adapters/runners/catalog.ts';
import { runCellLoop } from '../runtime/loop.ts';
import type { GitPort } from '../ports/git.port.ts';
import type { LoopbackApiPort } from '../ports/loopback-api.port.ts';
import type { OperatorEndpointPort } from '../ports/operator.port.ts';
import type { RunnerCatalogPort, RunnerPort } from '../ports/runner.port.ts';
import type { ForgePort } from '../ports/forge.port.ts';

// Vitest cannot load the `ROLE.md` text imports of the registry; this loop never reads built-in roles.
vi.mock('../builtin/registry.ts', () => ({ BUILTIN_ROLES: {} }));

const NOW = '2026-12-04T10:00:00.000Z';
const TTL_MS = 60_000;
const ANTIGRAVITY: RunnerQuota = {
  runner: 'antigravity',
  remainingPct: 80,
  resetsAt: null,
};

type Probes = string[];

const unusedPort = (): never => {
  throw new Error('not used by this test');
};

const quotaCatalog = (
  binaries: readonly string[],
  quota: RunnerQuota | null,
): { catalog: RunnerCatalogPort; probes: Probes } => {
  const probes: Probes = [];
  const catalog: RunnerCatalogPort = {
    ...createRunnerCatalog(async (binary) => binaries.includes(binary)),
    probeQuota: async (name) => {
      probes.push(name);
      return quota;
    },
  };
  return { catalog, probes };
};

const runClaims = async (
  catalog: RunnerCatalogPort,
  count: number,
  advanceMs = 0,
): Promise<unknown[]> => {
  const stop = new AbortController();
  const bodies: unknown[] = [];
  let now = Date.parse(NOW);
  const api: LoopbackApiPort = {
    request: async (method, path, body) => {
      if (path !== '/cells/claims') return { code: 200 };
      bodies.push(body);
      if (bodies.length >= count) stop.abort();
      now += advanceMs;
      return { code: 200, assignment: null };
    },
    events: unusedPort,
  };
  await runCellLoop({
    cellId: 'cell-1',
    repoRoot: '/repo',
    selfCommand: [],
    git: {} as GitPort,
    fs: {} as FsPort,
    runner: {} as RunnerPort,
    catalog,
    operator: {} as OperatorEndpointPort,
    rootLock: {} as LockPort,
    forgeOf: (): ForgePort => unusedPort(),
    trackRunner: async () => undefined,
    signal: stop.signal,
    api,
    clock: { now: () => now, sleep: async () => undefined },
    log: () => undefined,
  });
  return bodies;
};

describe('cell loop runner quota', () => {
  it('sends the live quota of an installed runner with the claim', async () => {
    const { catalog } = quotaCatalog(['agy'], ANTIGRAVITY);

    const [body] = await runClaims(catalog, 1);

    expect(body).toEqual({
      cellId: 'cell-1',
      quotas: [ANTIGRAVITY],
    });
  });

  it('reuses a quota probe within the cache TTL', async () => {
    const { catalog, probes } = quotaCatalog(['agy'], ANTIGRAVITY);

    await runClaims(catalog, 3, 1_000);

    expect(probes).toEqual(['antigravity']);
  });

  it('probes again once the cache TTL has passed', async () => {
    const { catalog, probes } = quotaCatalog(['agy'], ANTIGRAVITY);

    await runClaims(catalog, 2, TTL_MS);

    expect(probes).toEqual(['antigravity', 'antigravity']);
  });

  it('sends no entry when a runner reports no quota', async () => {
    const { catalog } = quotaCatalog(['agy'], null);

    const [body] = await runClaims(catalog, 1);

    expect(body).toEqual({ cellId: 'cell-1', quotas: [] });
  });

  it('keeps a null probe cached until the TTL has passed', async () => {
    const { catalog, probes } = quotaCatalog(['agy'], null);

    await runClaims(catalog, 3, 1_000);

    expect(probes).toEqual(['antigravity']);
  });

  it('does not probe a runner that is not installed', async () => {
    const { catalog, probes } = quotaCatalog([], ANTIGRAVITY);

    const [body] = await runClaims(catalog, 1);

    expect(probes).toEqual([]);
    expect(body).toEqual({ cellId: 'cell-1', quotas: [] });
  });
});
