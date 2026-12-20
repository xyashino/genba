import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  CELLS_FILE,
  DB_NAME_ENV,
  PORT_BASE_ENV,
  SLOT_ENV,
} from '@repo/line/runtime-paths';
import { createPortLeaseAllocator } from '@repo/host/process/port-lease';
import type { FsPort } from '@repo/host/ports/fs.port';
import type { DetachedSpec, ProcessPort } from '@repo/host/ports/process.port';
import { createEventBus } from '../../src/adapters/memory/event-bus.adapter.ts';
import { createSqliteStore } from '../../src/adapters/sqlite/store.ts';
import { createLineLoader } from '../../src/application/core/lines.ts';
import type { CellHomes } from '../../src/application/services/cells/cell-homes.ts';
import { createSupervisor } from '../../src/application/services/cells/supervisor.ts';
import { STANDARD_LINE } from '../support/standard-line.ts';

const DATA_DIR = '/repo/.genba-local';
const CELLS_PATH = join(DATA_DIR, CELLS_FILE);

const unused = (): never => {
  throw new Error('not used in test');
};

const createFakeFs = (seed: Record<string, string> = {}) => {
  const files = new Map(Object.entries(seed));
  const fs: FsPort = {
    readText: async (path) => {
      const value = files.get(path);
      if (value === undefined) throw new Error(`missing ${path}`);
      return value;
    },
    writeText: async (path, text) => {
      files.set(path, text);
    },
    appendText: async (path, text) => {
      files.set(path, `${files.get(path) ?? ''}${text}`);
    },
    remove: async (path) => {
      files.delete(path);
    },
    removeDir: async () => undefined,
    exists: async (path) => files.has(path),
    list: async () => [],
    filesAt: async () => [],
    readStdin: unused,
  };
  return { fs, files };
};

const createFakeProcesses = () => {
  let nextPid = 100;
  const spawned: DetachedSpec[] = [];
  const alive = new Set<number>();
  const aliveGroups = new Set<number>();
  const commands = new Map<number, string>();
  const terminateCalls: number[] = [];

  const processes: ProcessPort = {
    run: unused,
    spawnDetached: async (spec) => {
      const pid = (nextPid += 1);
      spawned.push(spec);
      alive.add(pid);
      commands.set(pid, `${spec.command} ${spec.args.join(' ')}`);
      return pid;
    },
    isAlive: (pid) => alive.has(pid),
    parentPid: () => 1,
    terminate: (pid) => {
      terminateCalls.push(pid);
      alive.delete(pid);
    },
    forceKill: (pid) => {
      alive.delete(pid);
    },
    signalGroup: (pid) => {
      aliveGroups.delete(pid);
    },
    isGroupAlive: (pid) => aliveGroups.has(pid),
    commandOf: async (pid) => commands.get(pid) ?? null,
    probeUrl: async () => false,
  };

  return { processes, spawned, alive, aliveGroups, commands, terminateCalls };
};

const idleHomes: CellHomes = {
  open: async () => undefined,
  note: async () => undefined,
  close: async () => undefined,
  known: async () => [],
};

const makeSupervisor = (
  options: {
    seed?: Record<string, string>;
    project?: string;
    isPortFree?: (port: number) => Promise<boolean>;
  } = {},
) => {
  const { fs, files } = createFakeFs(options.seed);
  const proc = createFakeProcesses();
  const events = createEventBus();
  let ids = 0;
  let now = 1_700_000_000_000;
  const portLease = createPortLeaseAllocator({
    base: 15_000,
    stride: 100,
    isPortFree: options.isPortFree ?? (async () => true),
  });
  const supervisor = createSupervisor({
    context: {
      store: createSqliteStore(':memory:'),
      clock: {
        now: () => now,
        sleep: async (ms) => {
          now += ms;
        },
      },
      newId: (prefix) => `${prefix}-${(ids += 1)}`,
      publish: events.publish,
      lineOf: createLineLoader(() => STANDARD_LINE),
    },
    process: proc.processes,
    fs,
    repoRoot: '/repo',
    dataDir: DATA_DIR,
    daemonUrl: 'http://127.0.0.1:7072',
    cellCommand: ['genba', '__cell'],
    newToken: () => `token-${(ids += 1)}`,
    homes: idleHomes,
    project: options.project ?? 'My App!',
    portLease,
  });
  return {
    supervisor,
    files,
    proc,
    portLease,
    advanceClock: (ms: number) => {
      now += ms;
    },
  };
};

describe('supervisor resource leases', () => {
  it('assigns distinct slot, port base, and db name to concurrent cells and persists them', async () => {
    const { supervisor, files, proc } = makeSupervisor();

    await supervisor.scale(2);

    const firstEnv = proc.spawned[0]!.env;
    const secondEnv = proc.spawned[1]!.env;
    expect(firstEnv[SLOT_ENV]).toBe('0');
    expect(secondEnv[SLOT_ENV]).toBe('1');
    expect(firstEnv[PORT_BASE_ENV]).toBe('15000');
    expect(secondEnv[PORT_BASE_ENV]).toBe('15100');
    expect(firstEnv[DB_NAME_ENV]).toBe('my_app_slot_0');
    expect(secondEnv[DB_NAME_ENV]).toBe('my_app_slot_1');

    const saved = JSON.parse(files.get(CELLS_PATH)!) as Array<{
      cellId: string;
      slotIndex: number;
      portBase: number;
      dbName: string;
    }>;
    expect(saved).toEqual([
      expect.objectContaining({
        cellId: 'cell-1',
        slotIndex: 0,
        portBase: 15_000,
        dbName: 'my_app_slot_0',
      }),
      expect.objectContaining({
        cellId: 'cell-2',
        slotIndex: 1,
        portBase: 15_100,
        dbName: 'my_app_slot_1',
      }),
    ]);
  });

  it('recovers older cells.json entries that lack lease fields', async () => {
    const legacy = JSON.stringify([
      { cellId: 'cell-1', pid: 555, runner: null },
    ]);
    const { supervisor, proc } = makeSupervisor({
      seed: { [CELLS_PATH]: legacy },
    });
    proc.alive.add(555);
    proc.commands.set(555, 'genba __cell cell-1');

    await supervisor.recover();

    expect(proc.terminateCalls).toEqual([555]);
    expect(proc.alive.has(555)).toBe(false);
  });

  it('releases the lease only after the cell and runner are confirmed dead', async () => {
    const { supervisor, proc, portLease, advanceClock } = makeSupervisor();
    await supervisor.scale(1);
    const cellPid = 101;
    proc.aliveGroups.add(900);
    supervisor.setRunner('cell-1', { pid: 900, command: 'claude' });
    expect(portLease.get('cell-1')).toBeDefined();

    proc.processes.signalGroup = () => undefined;
    proc.alive.delete(cellPid);
    await expect(supervisor.reconcile()).rejects.toThrow(
      'runner 900 did not exit after SIGKILL',
    );
    expect(portLease.get('cell-1')).toBeDefined();

    proc.processes.signalGroup = (pid) => {
      proc.aliveGroups.delete(pid);
    };
    await supervisor.reconcile();
    expect(proc.aliveGroups.has(900)).toBe(false);
    expect(portLease.get('cell-1')).toBeUndefined();

    advanceClock(1_000);
    await supervisor.reconcile();
    expect(proc.spawned).toHaveLength(2);
    expect(proc.spawned[1]!.env[PORT_BASE_ENV]).toBe('15000');

    await supervisor.stopAll();
    expect(portLease.get('cell-1')).toBeUndefined();
  });
});
