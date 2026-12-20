import { createEda, type Event } from '@repo/eda/eda';
import { tap } from 'rxjs';
import type { FactoryEvent } from '#application/core/context.ts';
import type { EventBus } from '#application/ports/event-bus.port.ts';
import type { StorePort } from '#application/ports/store.port.ts';

const defaultCreateId = (): string => crypto.randomUUID();
const defaultOnError = (error: unknown, streamIndex: number): void => {
  console.error(`Event bus subscriber ${streamIndex} failed`, error);
};

type FactoryEdaEvent = Event<
  FactoryEvent['type'],
  { event: FactoryEvent; seq: number }
>;

export type EdaEventBusOptions = {
  createId?: () => string;
  onError?: (error: unknown, streamIndex: number) => void;
};

export const createEdaEventBus = (
  store: Pick<StorePort, 'appendEvent'>,
  options: EdaEventBusOptions = {},
): EventBus => {
  const createId = options.createId ?? defaultCreateId;
  const onError = options.onError ?? defaultOnError;
  const eda = createEda<FactoryEdaEvent>({ createId, onError });
  return {
    publish: (event) => {
      const stored = store.appendEvent({
        id: createId(),
        type: event.type,
        payload: event,
        occurredAt: event.at,
      });
      eda.emit(event.type, { event, seq: stored.seq });
    },
    subscribe: (listener) =>
      eda.createRegistry(
        eda
          .ofAny()
          .pipe(
            tap((envelope) =>
              listener(envelope.payload.event, envelope.payload.seq),
            ),
          ),
      ),
  };
};
