import { createServer } from 'node:net';
import type { Server } from 'node:net';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PORT_BASE,
  DEFAULT_PORT_STRIDE,
  createPortLeaseAllocator,
} from '../process/port-lease.ts';

const listenOnLoopback = (port: number): Promise<Server> =>
  new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve(server));
  });

const closeServer = (server: Server): Promise<void> =>
  new Promise((resolve) => {
    server.close(() => resolve());
  });

describe('port lease allocator', () => {
  it('assigns distinct non-overlapping port ranges and reuses them after release', async () => {
    const allocator = createPortLeaseAllocator({
      base: 20_000,
      stride: 100,
      isPortFree: async () => true,
    });

    const first = await allocator.acquire('cell-1', 0, 'app_slot_0');
    const second = await allocator.acquire('cell-2', 0, 'app_slot_1');

    expect(first).toEqual({
      slotIndex: 0,
      portBase: 20_000,
      dbName: 'app_slot_0',
    });
    expect(second).toEqual({
      slotIndex: 0,
      portBase: 20_100,
      dbName: 'app_slot_1',
    });

    allocator.release('cell-1');
    const reused = await allocator.acquire('cell-3', 0, 'app_slot_0');
    expect(reused.portBase).toBe(20_000);
    expect(allocator.get('cell-1')).toBeUndefined();
  });

  it('skips a port block occupied on loopback 127.0.0.1', async () => {
    const occupied = await listenOnLoopback(0);
    const address = occupied.address();
    if (address === null || typeof address === 'string') {
      await closeServer(occupied);
      throw new Error('expected TCP loopback address');
    }
    const base = Math.max(DEFAULT_PORT_BASE, address.port);
    const allocator = createPortLeaseAllocator({
      base,
      stride: DEFAULT_PORT_STRIDE,
      offsets: [0, 1, 2],
    });

    try {
      const lease = await allocator.acquire('cell-1', 0, 'app_slot_0');
      expect(lease.portBase).toBeGreaterThanOrEqual(base);
      expect(lease.portBase).not.toBe(address.port);

      const probeOnly = createPortLeaseAllocator({
        base: address.port,
        stride: DEFAULT_PORT_STRIDE,
        offsets: [0, 10],
      });
      const skipped = await probeOnly.acquire('cell-1', 0, 'app_slot_0');
      expect(skipped.portBase).toBeGreaterThanOrEqual(
        address.port + DEFAULT_PORT_STRIDE,
      );
    } finally {
      await closeServer(occupied);
    }
  });
});
