import { describe, expect, it, vi } from 'vitest';
import { createEdaEventBus } from '#adapters/eda/event-bus.adapter.ts';
import { createSqliteStore } from '#adapters/sqlite/store.ts';
import type { FactoryEvent } from '#application/core/context.ts';

const AT = '2026-11-27T10:00:00.000Z';

const makeEvent = (order: string): FactoryEvent => ({
  type: 'order',
  at: AT,
  order,
  status: 'queued',
});

describe('createEdaEventBus', () => {
  it('persists events before dispatching with their assigned seq', () => {
    const store = createSqliteStore(':memory:');
    const bus = createEdaEventBus(store);
    const seen: Array<{ order?: string; seq?: number; stored: number }> = [];

    bus.subscribe((event, seq) => {
      seen.push({
        order: event.order,
        seq,
        stored: store.eventsSince(0).length,
      });
    });

    bus.publish(makeEvent('first'));
    bus.publish(makeEvent('second'));

    expect(seen).toEqual([
      { order: 'first', seq: 1, stored: 1 },
      { order: 'second', seq: 2, stored: 2 },
    ]);
    store.close();
  });

  it('isolates throwing subscribers, invokes onError, and keeps delivering', () => {
    const store = createSqliteStore(':memory:');
    const onError = vi.fn();
    const bus = createEdaEventBus(store, { onError });
    const boom = new Error('listener exploded');
    const healthy: Array<string | undefined> = [];
    const recovered: Array<string | undefined> = [];
    let shouldThrow = true;

    bus.subscribe((event) => {
      if (shouldThrow) {
        shouldThrow = false;
        throw boom;
      }
      recovered.push(event.order);
    });
    const unsubscribeHealthy = bus.subscribe((event) => {
      healthy.push(event.order);
    });

    bus.publish(makeEvent('one'));
    bus.publish(makeEvent('two'));
    unsubscribeHealthy();
    bus.publish(makeEvent('three'));

    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledWith(boom, 0);
    expect(healthy).toEqual(['one', 'two']);
    expect(recovered).toEqual(['two', 'three']);
    store.close();
  });
});
