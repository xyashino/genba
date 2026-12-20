---
scope: genba/factory
summary: Add SQLite events outbox, eda bus adapter, and SSE replay
why: Persist factory events across restarts, isolate subscriber errors, and allow gap-free SSE reconnect replay
date: 2026-12-20
---

- Added `events` table in `packages/factory/src/db/schema.ts` with `seq`, unique `id`, `type`, JSON `payload`, and `occurredAt`, plus migration `0006_events_outbox.sql`.
- Extended `StorePort` and SQLite store with `appendEvent` and `eventsSince(sinceSeq, limit?)`.
- Added `packages/factory/src/adapters/eda/event-bus.adapter.ts` using `@repo/eda/eda` and `rxjs`, persisting before dispatch and isolating subscriber errors via `onError`.
- Restricted `rxjs` and `@repo/eda` imports from `src/domain/` and `src/application/` in `packages/factory/eslint.config.mjs`.
- Wired `createEdaEventBus` in `packages/factory/src/bootstrap/transport.ts` and `packages/factory/test/support/test-app.ts`.
- Updated `packages/factory/src/adapters/hono/routes/events.route.ts` for SSE replay and error logging.
  - Emits `id: <seq>` and replays from `Last-Event-ID` or `?since=<seq>` in `SSE_REPLAY_LIMIT` chunks with live-buffer dedup.
  - Returns `400` on invalid `?since=` and logs stream write errors.
