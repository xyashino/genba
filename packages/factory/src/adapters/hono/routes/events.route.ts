import { Hono, type Context } from 'hono';
import { streamSSE } from 'hono/streaming';
import type { FactoryEvent } from '#application/core/context.ts';
import { BadRequest } from '#application/core/error-handling.ts';
import { authorize } from '#application/core/procedure.ts';
import { SSE_KEEPALIVE_MS, SSE_REPLAY_LIMIT } from '#config.ts';
import type { AppEnv } from '../types.ts';

const NON_NEGATIVE_INT = /^\d+$/;

type BufferedEvent = {
  event: FactoryEvent;
  seq: number | undefined;
};

const parseNonNegativeInt = (raw: string | undefined): number | null => {
  if (raw === undefined) return null;
  const trimmed = raw.trim();
  if (!NON_NEGATIVE_INT.test(trimmed)) return null;
  const parsed = Number(trimmed);
  return Number.isSafeInteger(parsed) ? parsed : null;
};

const parseCursor = (c: Context<AppEnv>): number | null => {
  const fromHeader = parseNonNegativeInt(c.req.header('Last-Event-ID'));
  if (fromHeader !== null) return fromHeader;
  const since = c.req.query('since');
  if (since === undefined) return null;
  const fromQuery = parseNonNegativeInt(since);
  if (fromQuery === null) {
    throw new BadRequest('since must be a non-negative integer');
  }
  return fromQuery;
};

const onStreamError = (error: unknown): void => {
  console.error('SSE stream write failed', error);
};

const untilAborted = (signal: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    if (signal.aborted) resolve();
    else signal.addEventListener('abort', () => resolve(), { once: true });
  });

const streamEvents = (c: Context<AppEnv>): Response => {
  const ctx = authorize('cli', c.get('transport'));
  const cursor = parseCursor(c);
  return streamSSE(c, async (stream) => {
    const closed = new AbortController();
    stream.onAbort(() => closed.abort());
    let writes: Promise<unknown> = Promise.resolve();
    const enqueue = (write: () => Promise<unknown>): void => {
      writes = writes.then(write).catch(onStreamError);
    };
    let lastSeq = cursor ?? -1;
    let replaying = cursor !== null;
    const buffer: BufferedEvent[] = [];
    const writeEvent = (event: FactoryEvent, seq?: number): void => {
      if (seq !== undefined && seq <= lastSeq) return;
      if (seq !== undefined) lastSeq = seq;
      enqueue(() =>
        stream.writeSSE({
          ...(seq === undefined ? {} : { id: String(seq) }),
          event: event.type,
          data: JSON.stringify(event),
        }),
      );
    };
    // Subscribe before replay or `connected` so no event falls between the handoff.
    const unsubscribe = ctx.events.subscribe((event, seq) => {
      if (replaying) {
        buffer.push({ event, seq });
        return;
      }
      writeEvent(event, seq);
    });
    if (cursor === null) {
      enqueue(() => stream.write(': connected\n\n'));
    } else {
      for (;;) {
        const batch = ctx.store.eventsSince(lastSeq, SSE_REPLAY_LIMIT);
        for (const row of batch) writeEvent(row.payload, row.seq);
        if (batch.length < SSE_REPLAY_LIMIT) break;
      }
      replaying = false;
      for (const item of buffer) writeEvent(item.event, item.seq);
      buffer.length = 0;
    }
    const keepalive = setInterval(
      () => enqueue(() => stream.write(': beat\n\n')),
      SSE_KEEPALIVE_MS,
    );
    try {
      await untilAborted(AbortSignal.any([ctx.signal, closed.signal]));
    } finally {
      clearInterval(keepalive);
      unsubscribe();
    }
  });
};

export const eventsRoute = new Hono<AppEnv>().get('/', streamEvents);
