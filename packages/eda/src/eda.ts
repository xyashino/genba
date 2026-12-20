import {
  EMPTY,
  type Observable,
  type OperatorFunction,
  Subject,
  Subscription,
  catchError,
  filter,
  map,
  tap,
} from 'rxjs';

const DEFAULT_CREATE_ID = (): string => crypto.randomUUID();
const DEFAULT_NOW = (): number => Date.now();

export type EventMeta = {
  id: string;
  occurredAt: number;
};

export type Event<TType extends string = string, TPayload = void> = [
  TPayload,
] extends [void]
  ? { type: TType; meta: EventMeta }
  : { type: TType; payload: TPayload; meta: EventMeta };

export type TriggerEvent<
  TKey extends `[TRIGGER]_${string}`,
  TPayload = void,
> = Event<TKey, TPayload>;

export type TaskEvent<TKey extends `[TASK]_${string}`, TPayload = void> = Event<
  TKey,
  TPayload
>;

export type FactEvent<TKey extends `[FACT]_${string}`, TPayload = void> = Event<
  TKey,
  TPayload
>;

export type EffectEvent<
  TKey extends `[EFFECT]_${string}`,
  TPayload = void,
> = Event<TKey, TPayload>;

export type InferPayload<TEvents extends Event, TType extends TEvents['type']> =
  Extract<TEvents, { type: TType }> extends { payload: infer TPayload }
    ? TPayload
    : void;

export type OnlyFact<T extends Event> = Extract<
  T,
  { type: `[FACT]_${string}` }
>;

export type OnlyTrigger<T extends Event> = Extract<
  T,
  { type: `[TRIGGER]_${string}` }
>;

export type ExcludeTrigger<T extends Event> = Exclude<
  T,
  { type: `[TRIGGER]_${string}` }
>;

export type EdaOptions = {
  createId?: () => string;
  now?: () => number;
  onError?: (error: unknown, streamIndex: number) => void;
};

type EventArgs<TEvents extends Event, TType extends TEvents['type']> = [
  InferPayload<TEvents, TType>,
] extends [void]
  ? [type: TType]
  : [type: TType, payload: InferPayload<TEvents, TType>];

type EventInput<TEvent extends Event> = TEvent extends Event
  ? Omit<TEvent, 'meta'>
  : never;

const createMeta = (createId: () => string, now: () => number): EventMeta => ({
  id: createId(),
  occurredAt: now(),
});

const buildEvent = <TEvents extends Event>(
  type: TEvents['type'],
  meta: EventMeta,
  hasPayload: boolean,
  payload?: unknown,
): TEvents =>
  (hasPayload ? { type, payload, meta } : { type, meta }) as TEvents;

export const createEda = <TEvents extends Event>(options: EdaOptions = {}) => {
  const createId = options.createId ?? DEFAULT_CREATE_ID;
  const now = options.now ?? DEFAULT_NOW;
  const bus$ = new Subject<TEvents>();

  const emitRaw = (
    type: TEvents['type'],
    hasPayload: boolean,
    payload?: unknown,
  ): void => {
    const meta = createMeta(createId, now);
    bus$.next(buildEvent<TEvents>(type, meta, hasPayload, payload));
  };

  const ofAny = (): Observable<TEvents> => bus$.asObservable();

  const ofType = <TType extends TEvents['type']>(
    type: TType,
  ): Observable<InferPayload<TEvents, TType>> =>
    bus$.pipe(
      filter(
        (event): event is Extract<TEvents, { type: TType }> =>
          event.type === type,
      ),
      map(
        (event) =>
          ('payload' in event ? event.payload : undefined) as InferPayload<
            TEvents,
            TType
          >,
      ),
    );

  const emit = <TType extends TEvents['type']>(
    ...args: EventArgs<TEvents, TType>
  ): void => {
    emitRaw(args[0], args.length > 1, args[1]);
  };

  const trigger = <TType extends OnlyTrigger<TEvents>['type']>(
    ...args: EventArgs<TEvents, TType>
  ): void => {
    emitRaw(args[0], args.length > 1, args[1]);
  };

  const forwardAs = <TType extends ExcludeTrigger<TEvents>['type']>(
    type: TType,
  ): OperatorFunction<
    InferPayload<TEvents, TType>,
    InferPayload<TEvents, TType>
  > =>
    tap((payload) => {
      emitRaw(type, payload !== undefined, payload);
    });

  const createRegistry = (
    ...streams: Array<Observable<unknown>>
  ): (() => void) => {
    const subscription = new Subscription();

    streams.forEach((stream, index) => {
      const safeStream = stream.pipe(
        catchError((error, caught) => {
          options.onError?.(error, index);
          return caught;
        }),
      );

      subscription.add(safeStream.subscribe());
    });

    return () => {
      subscription.unsubscribe();
    };
  };

  const createForwardErrorAs = <TResult>(
    parseError: (error: unknown) => EventInput<OnlyFact<TEvents>> | null,
  ): OperatorFunction<TResult, TResult> =>
    catchError((error) => {
      const fact = parseError(error);

      if (fact !== null) {
        emitRaw(
          fact.type,
          'payload' in fact,
          'payload' in fact ? fact.payload : undefined,
        );
      }

      return EMPTY;
    });

  const destroy = (): void => {
    bus$.complete();
  };

  return {
    ofAny,
    ofType,
    trigger,
    emit,
    forwardAs,
    createRegistry,
    createForwardErrorAs,
    destroy,
  };
};
