import { map, of, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import {
  type EffectEvent,
  type FactEvent,
  type TaskEvent,
  type TriggerEvent,
  createEda,
} from '../eda.ts';

type TestEvent =
  | TriggerEvent<'[TRIGGER]_PING'>
  | TriggerEvent<'[TRIGGER]_LOAD', { id: string }>
  | TaskEvent<'[TASK]_FETCH', { id: string }>
  | FactEvent<'[FACT]_LOADED', { id: string; count: number }>
  | FactEvent<'[FACT]_FAILED', { reason: string }>
  | EffectEvent<'[EFFECT]_LOG', { message: string }>;

describe('createEda', () => {
  it('delivers void trigger events to ofType subscribers', () => {
    const eda = createEda<TestEvent>();
    const received: Array<unknown> = [];
    eda.ofType('[TRIGGER]_PING').subscribe((payload) => {
      received.push(payload);
    });

    eda.trigger('[TRIGGER]_PING');

    expect(received).toEqual([undefined]);
  });

  it('delivers payload trigger events to ofType subscribers', () => {
    const eda = createEda<TestEvent>();
    const received: Array<{ id: string }> = [];
    eda.ofType('[TRIGGER]_LOAD').subscribe((payload) => {
      received.push(payload);
    });

    eda.trigger('[TRIGGER]_LOAD', { id: 'order-1' });

    expect(received).toEqual([{ id: 'order-1' }]);
  });

  it('attaches custom metadata to every event seen by ofAny', () => {
    let seq = 0;
    const createId = () => `evt-${++seq}`;
    const now = () => 1_700_000_000_000 + seq;
    const eda = createEda<TestEvent>({ createId, now });
    const received: Array<TestEvent> = [];
    eda.ofAny().subscribe((event) => {
      received.push(event);
    });

    eda.trigger('[TRIGGER]_PING');
    eda.emit('[FACT]_LOADED', { id: 'order-2', count: 3 });

    expect(received).toEqual([
      {
        type: '[TRIGGER]_PING',
        meta: { id: 'evt-1', occurredAt: 1_700_000_000_001 },
      },
      {
        type: '[FACT]_LOADED',
        payload: { id: 'order-2', count: 3 },
        meta: { id: 'evt-2', occurredAt: 1_700_000_000_002 },
      },
    ]);
  });

  it('forwards payload through while emitting a non-trigger event', () => {
    const eda = createEda<TestEvent>();
    const passed: Array<{ id: string; count: number }> = [];
    const emitted: Array<{ id: string; count: number }> = [];
    eda.ofType('[FACT]_LOADED').subscribe((payload) => {
      emitted.push(payload);
    });

    of({ id: 'order-3', count: 7 })
      .pipe(eda.forwardAs('[FACT]_LOADED'))
      .subscribe((value) => {
        passed.push(value);
      });

    expect(passed).toEqual([{ id: 'order-3', count: 7 }]);
    expect(emitted).toEqual([{ id: 'order-3', count: 7 }]);
  });

  it('isolates failing registry streams, reports errors, and cleans up on unsubscribe', () => {
    const onError = vi.fn();
    const eda = createEda<TestEvent>({ onError });
    const boom = new Error('subscriber failed');
    const healthy: Array<string> = [];
    const recovered: Array<string> = [];
    let shouldThrow = true;

    const failingStream = eda.ofType('[TRIGGER]_LOAD').pipe(
      map((payload) => {
        if (shouldThrow) {
          shouldThrow = false;
          throw boom;
        }
        recovered.push(payload.id);
        return payload.id;
      }),
    );

    const healthyStream = eda.ofType('[TRIGGER]_LOAD').pipe(
      map((payload) => {
        healthy.push(payload.id);
        return payload.id;
      }),
    );

    const dispose = eda.createRegistry(failingStream, healthyStream);

    eda.trigger('[TRIGGER]_LOAD', { id: 'first' });
    eda.trigger('[TRIGGER]_LOAD', { id: 'second' });
    dispose();
    eda.trigger('[TRIGGER]_LOAD', { id: 'third' });

    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledWith(boom, 0);
    expect(healthy).toEqual(['first', 'second']);
    expect(recovered).toEqual(['second']);
  });

  it('emits a fact event when createForwardErrorAs parses an error', () => {
    const eda = createEda<TestEvent>();
    const facts: Array<{ reason: string }> = [];
    const next = vi.fn();
    eda.ofType('[FACT]_FAILED').subscribe((payload) => {
      facts.push(payload);
    });

    throwError(() => new Error('network down'))
      .pipe(
        eda.createForwardErrorAs((error) => ({
          type: '[FACT]_FAILED',
          payload: {
            reason: error instanceof Error ? error.message : 'unknown',
          },
        })),
      )
      .subscribe({ next });

    expect(next).not.toHaveBeenCalled();
    expect(facts).toEqual([{ reason: 'network down' }]);
  });

  it('ignores errors when createForwardErrorAs returns null', () => {
    const eda = createEda<TestEvent>();
    const events: Array<TestEvent> = [];
    eda.ofAny().subscribe((event) => {
      events.push(event);
    });

    throwError(() => new Error('ignored'))
      .pipe(eda.createForwardErrorAs(() => null))
      .subscribe();

    expect(events).toEqual([]);
  });

  it('stops delivering further events after destroy', () => {
    const eda = createEda<TestEvent>();
    const received: Array<TestEvent> = [];
    const complete = vi.fn();
    eda.ofAny().subscribe({
      next: (event) => {
        received.push(event);
      },
      complete,
    });

    eda.trigger('[TRIGGER]_PING');
    eda.destroy();
    eda.trigger('[TRIGGER]_PING');

    expect(complete).toHaveBeenCalledTimes(1);
    expect(received).toHaveLength(1);
  });

  it('enforces trigger and payload contracts at the type level', () => {
    const eda = createEda<TestEvent>();

    const verifyTypeConstraints = () => {
      // @ts-expect-error non-trigger events cannot be passed to trigger
      eda.trigger('[FACT]_LOADED', { id: 'x', count: 1 });
      // @ts-expect-error void trigger does not accept a payload
      eda.trigger('[TRIGGER]_PING', { extra: true });
      // @ts-expect-error payload trigger requires a payload
      eda.trigger('[TRIGGER]_LOAD');
      // @ts-expect-error trigger events cannot be passed to forwardAs
      eda.forwardAs('[TRIGGER]_LOAD');
    };

    expect(typeof verifyTypeConstraints).toBe('function');
  });
});
