import { createServer } from 'node:net';

export const DEFAULT_PORT_BASE = 10_000;
export const DEFAULT_PORT_STRIDE = 100;
export const PROBE_OFFSETS: readonly number[] = [0, 1, 2, 10, 50];
const PROBE_HOST = '127.0.0.1';
const MAX_PORT = 65_535;

export type CellLease = {
  slotIndex: number;
  portBase: number;
  dbName: string;
};

export type PortProbe = (port: number) => Promise<boolean>;

export type PortLeaseAllocatorOptions = {
  base?: number;
  stride?: number;
  offsets?: readonly number[];
  isPortFree?: PortProbe;
};

export type PortLeaseAllocator = {
  acquire(
    cellId: string,
    slotIndex: number,
    dbName: string,
  ): Promise<CellLease>;
  release(cellId: string): void;
  get(cellId: string): CellLease | undefined;
};

const defaultIsPortFree = (port: number): Promise<boolean> =>
  new Promise((resolve) => {
    const server = createServer();
    server.once('error', () => resolve(false));
    server.listen(port, PROBE_HOST, () => {
      server.close(() => resolve(true));
    });
  });

const blockOverlaps = (a: number, b: number, stride: number): boolean =>
  Math.abs(a - b) < stride;

export const createPortLeaseAllocator = (
  options: PortLeaseAllocatorOptions = {},
): PortLeaseAllocator => {
  const base = options.base ?? DEFAULT_PORT_BASE;
  const stride = options.stride ?? DEFAULT_PORT_STRIDE;
  const offsets = options.offsets ?? PROBE_OFFSETS;
  const isPortFree = options.isPortFree ?? defaultIsPortFree;
  const leases = new Map<string, CellLease>();

  const isLeased = (cellId: string, candidate: number): boolean => {
    for (const [owner, lease] of leases) {
      if (
        owner !== cellId &&
        blockOverlaps(lease.portBase, candidate, stride)
      ) {
        return true;
      }
    }
    return false;
  };

  const isBlockFree = async (candidate: number): Promise<boolean> => {
    const results = await Promise.all(
      offsets.map((offset) => isPortFree(candidate + offset)),
    );
    return results.every(Boolean);
  };

  return {
    acquire: async (cellId, slotIndex, dbName) => {
      const start = base + slotIndex * stride;
      for (
        let candidate = start;
        candidate + stride - 1 <= MAX_PORT;
        candidate += stride
      ) {
        if (isLeased(cellId, candidate)) continue;
        if (!(await isBlockFree(candidate))) continue;
        const lease: CellLease = { slotIndex, portBase: candidate, dbName };
        leases.set(cellId, lease);
        return lease;
      }
      throw new Error(`no free port range found starting from ${start}`);
    },
    release: (cellId) => {
      leases.delete(cellId);
    },
    get: (cellId) => leases.get(cellId),
  };
};
