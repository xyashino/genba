import { describe, expect, it, vi } from 'vitest';
import type { HerdrCoreFactEvent } from '@repo/runners/herdr-core';
import type { LoopbackApiPort } from '../ports/loopback-api.port.ts';
import { createCellEventForwarder } from '../runtime/deps.ts';

const fact = (payload: HerdrCoreFactEvent['payload']): HerdrCoreFactEvent => ({
  id: 'ev-1',
  occurredAt: '2026-12-21T20:00:00.000Z',
  type: `[FACT]_HERDR_${payload.kind.toUpperCase()}` as HerdrCoreFactEvent['type'],
  payload,
});

describe('createCellEventForwarder', () => {
  it('forwards redacted status, turn, and foreground facts with active target', () => {
    const calls: Array<{ method: string; path: string; body: unknown }> = [];
    const api: Pick<LoopbackApiPort, 'request'> = {
      request: vi.fn(async (method, path, body) => {
        calls.push({ method, path, body });
        return { code: 200 };
      }),
    };
    const forward = createCellEventForwarder(api, () => ({
      orderId: 'add-login',
      stationId: 'build',
    }));

    const syntheticToken = ['ghp', 'x'.repeat(36)].join('_');
    forward(
      fact({
        kind: 'status',
        address: 'term-1',
        turn: 1,
        status: {
          state: 'working',
          msg: `using key ${syntheticToken}`,
        },
      }),
    );
    forward(
      fact({
        kind: 'turn',
        address: 'term-1',
        turn: 2,
      }),
    );
    forward(
      fact({
        kind: 'foreground',
        address: 'term-1',
        foreground: 'vitest',
      }),
    );

    expect(calls).toHaveLength(3);
    expect(calls[0]).toEqual({
      method: 'POST',
      path: '/cells/events',
      body: {
        orderId: 'add-login',
        stationId: 'build',
        kind: 'status',
        state: 'working',
        turn: 1,
        detail: 'using key [redacted GitHub token]',
      },
    });
    expect(calls[1]).toEqual({
      method: 'POST',
      path: '/cells/events',
      body: {
        orderId: 'add-login',
        stationId: 'build',
        kind: 'turn',
        turn: 2,
      },
    });
    expect(calls[2]).toEqual({
      method: 'POST',
      path: '/cells/events',
      body: {
        orderId: 'add-login',
        stationId: 'build',
        kind: 'foreground',
        detail: 'vitest',
      },
    });
  });

  it('deduplicates consecutive identical events per address and resets after terminal kind', () => {
    const request = vi.fn(async () => ({ code: 200 }));
    const api: Pick<LoopbackApiPort, 'request'> = { request };
    const forward = createCellEventForwarder(api);

    forward(
      fact({ kind: 'foreground', address: 'term-1', foreground: 'node' }),
    );
    forward(
      fact({ kind: 'foreground', address: 'term-1', foreground: 'node' }),
    );
    forward(
      fact({ kind: 'foreground', address: 'term-2', foreground: 'node' }),
    );
    forward(fact({ kind: 'foreground', address: 'term-1', foreground: 'bun' }));
    forward(fact({ kind: 'finished', address: 'term-1', state: 'finished' }));
    forward(fact({ kind: 'foreground', address: 'term-1', foreground: 'bun' }));

    expect(request).toHaveBeenCalledTimes(5);
  });

  it('ignores non-contract event kinds such as created and removed', () => {
    const request = vi.fn(async () => ({ code: 200 }));
    const forward = createCellEventForwarder({ request });

    forward(fact({ kind: 'created', address: 'term-1' }));
    forward(fact({ kind: 'removed', address: 'term-1' }));

    expect(request).not.toHaveBeenCalled();
  });

  it('swallows rejected and synchronous transport errors without throwing', async () => {
    const rejectingApi: Pick<LoopbackApiPort, 'request'> = {
      request: vi.fn(async () => {
        throw new Error('factory unreachable');
      }),
    };
    const throwingApi: Pick<LoopbackApiPort, 'request'> = {
      request: vi.fn(() => {
        throw new Error('sync boom');
      }),
    };

    const forwardReject = createCellEventForwarder(rejectingApi);
    const forwardThrow = createCellEventForwarder(throwingApi);

    expect(() =>
      forwardReject(
        fact({ kind: 'status', address: 'term-1', state: 'working' }),
      ),
    ).not.toThrow();
    expect(() =>
      forwardThrow(
        fact({ kind: 'status', address: 'term-1', state: 'working' }),
      ),
    ).not.toThrow();

    await Promise.resolve();
  });
});
