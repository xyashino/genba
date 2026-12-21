import type {
  CellEventBody,
  CellEventKind,
} from '@repo/contracts/factory.contract';
import { createGitClient } from '@repo/forge/git';
import { createForgeRouter } from '../adapters/forge/forge.ts';
import { createFileLock } from '@repo/host/fs/lock';
import { createNodeFs } from '@repo/host/fs/node-fs';
import { redactSecrets } from '@repo/line/secrets';
import { createLoopbackEndpoint } from '../adapters/operator-endpoint/loopback.ts';
import { selfCommand } from '@repo/host/process/self';
import { createProcessAdapter } from '@repo/host/process/spawn';
import { createSystemClock } from '@repo/host/process/system-clock';
import { createRunnerCatalog } from '@repo/runners/catalog';
import { createHeadlessRunner } from '@repo/runners/headless';
import {
  createHerdrCoreRunner,
  type HerdrCoreFactEvent,
} from '@repo/runners/herdr-core';
import { createRoutingRunner } from '@repo/runners/routing';
import type { LoopbackApiPort } from '../ports/loopback-api.port.ts';
import type { ActiveJobTarget } from './context.ts';
import type { LoopDeps } from './loop.ts';

const CONTRACT_EVENT_KINDS = new Set<string>([
  'status',
  'turn',
  'foreground',
  'finished',
  'lost',
  'restarted',
]);
const TERMINAL_EVENT_KINDS = new Set<string>(['finished', 'lost']);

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
      | 'replacesSha'
      | 'fallbackLine'
    >
  >;

const isContractEventKind = (value: string): value is CellEventKind =>
  CONTRACT_EVENT_KINDS.has(value);

const detailOfEvent = (
  payload: HerdrCoreFactEvent['payload'],
): string | undefined => {
  if (payload.kind === 'foreground') return payload.foreground;
  if (payload.status?.msg !== undefined) return payload.status.msg;
  return payload.reason ?? undefined;
};

export const createCellEventForwarder = (
  api: Pick<LoopbackApiPort, 'request'>,
  getTarget?: () => ActiveJobTarget | undefined,
): ((event: HerdrCoreFactEvent) => void) => {
  const lastByAddress = new Map<string, string>();
  return (event) => {
    const { payload } = event;
    if (!isContractEventKind(payload.kind)) return;
    const rawState = payload.status?.state ?? payload.state;
    const state =
      rawState !== undefined && rawState.length > 0
        ? redactSecrets(rawState)
        : undefined;
    const turn =
      payload.turn !== undefined &&
      Number.isInteger(payload.turn) &&
      payload.turn >= 0
        ? payload.turn
        : undefined;
    const rawDetail = detailOfEvent(payload);
    const detail =
      rawDetail !== undefined && rawDetail.length > 0
        ? redactSecrets(rawDetail)
        : undefined;
    const key = JSON.stringify([
      payload.kind,
      state ?? '',
      turn ?? '',
      detail ?? '',
    ]);
    if (lastByAddress.get(payload.address) === key) return;
    if (TERMINAL_EVENT_KINDS.has(payload.kind)) {
      lastByAddress.delete(payload.address);
    } else {
      lastByAddress.set(payload.address, key);
    }
    const target = getTarget?.();
    const body: CellEventBody = {
      ...(target !== undefined ? target : {}),
      kind: payload.kind,
      ...(state !== undefined ? { state } : {}),
      ...(turn !== undefined ? { turn } : {}),
      ...(detail !== undefined ? { detail } : {}),
    };
    try {
      void api.request('POST', '/cells/events', body).catch(() => undefined);
    } catch {
      // Best-effort telemetry: transport errors must not affect an active station.
    }
  };
};

export const cellDepsOf = (wiring: CellWiring): LoopDeps => {
  const processes = createProcessAdapter();
  const git = createGitClient(processes, createNodeFs());
  const self = selfCommand();
  let activeTarget: ActiveJobTarget | undefined;
  return {
    ...wiring,
    git,
    rootLock: createFileLock('changeover.lock'),
    selfCommand: self,
    fs: createNodeFs(),
    clock: createSystemClock(),
    activeTarget: {
      get: () => activeTarget,
      set: (target) => {
        activeTarget = target;
      },
    },
    runner: createRoutingRunner(
      createHeadlessRunner(),
      createHerdrCoreRunner({
        process: processes,
        repoRoot: wiring.repoRoot,
        execCommand: [...self, '__exec'],
        onEvent: createCellEventForwarder(wiring.api, () => activeTarget),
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
