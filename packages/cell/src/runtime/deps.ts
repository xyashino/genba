import { join } from 'node:path';
import { createGitClient } from '@repo/forge/git';
import { createForgeRouter } from '../adapters/forge/forge.ts';
import { createFileLock } from '@repo/host/fs/lock';
import { createNodeFs } from '@repo/host/fs/node-fs';
import { createLoopbackEndpoint } from '../adapters/operator-endpoint/loopback.ts';
import { selfCommand } from '@repo/host/process/self';
import { createProcessAdapter } from '@repo/host/process/spawn';
import { createSystemClock } from '@repo/host/process/system-clock';
import { createRunnerCatalog } from '@repo/runners/catalog';
import { createHeadlessRunner } from '@repo/runners/headless';
import { createHerdrRunner } from '@repo/runners/herdr';
import { createHerdrCoreRunner } from '@repo/runners/herdr-core';
import { createHerdrWorkspaces } from '@repo/host/herdr-workspaces';
import { createRoutingRunner } from '@repo/runners/routing';
import { DATA_DIR } from '@repo/line/runtime-paths';
import type { LoopDeps } from './loop.ts';

export type CellWiring = Pick<
  LoopDeps,
  'cellId' | 'repoRoot' | 'api' | 'signal' | 'trackRunner' | 'log'
> &
  Partial<
    Pick<
      LoopDeps,
      | 'deliver'
      | 'baseRef'
      | 'branch'
      | 'skipOrderRemoval'
      | 'herdr'
      | 'replacesSha'
      | 'fallbackLine'
    >
  >;

export const cellDepsOf = (wiring: CellWiring): LoopDeps => {
  const processes = createProcessAdapter();
  const git = createGitClient(processes, createNodeFs());
  const self = selfCommand();
  return {
    ...wiring,
    git,
    rootLock: createFileLock('changeover.lock'),
    selfCommand: self,
    fs: createNodeFs(),
    clock: createSystemClock(),
    runner: createRoutingRunner(
      createHeadlessRunner(),
      createHerdrRunner({
        process: processes,
        repoRoot: wiring.repoRoot,
        execCommand: [...self, '__exec'],
        workspaces: createHerdrWorkspaces({
          process: processes,
          fs: createNodeFs(),
          lock: createFileLock('herdr.lock'),
          dataDir: join(wiring.repoRoot, DATA_DIR),
        }),
      }),
      createHerdrCoreRunner({
        process: processes,
        repoRoot: wiring.repoRoot,
        execCommand: [...self, '__exec'],
        signal: wiring.signal,
      }),
    ),
    catalog: createRunnerCatalog(),
    operator: createLoopbackEndpoint(),
    forgeOf: (manifest) =>
      createForgeRouter({
        process: processes,
        git,
        config: {
          provider: manifest.git.provider,
          host: manifest.git.host,
        },
      }),
  };
};
