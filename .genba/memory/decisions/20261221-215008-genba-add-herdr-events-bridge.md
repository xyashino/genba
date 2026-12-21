---
scope: genba
summary: Bridge herdr-core agent facts into Factory events outbox and SSE
why: Expose live status, turn, and foreground updates over GET /events without coupling Factory or contracts to herdr-core internals
date: 2026-12-21
sources:
  - packages/contracts/src/factory.contract.ts
  - packages/factory/src/application/procedures/cells/record-cell-event.procedure.ts
  - packages/runners/src/herdr-core.ts
  - packages/cell/src/runtime/deps.ts
tags: [factory, cell, runners, sse]
---

- Add runner-agnostic `recordCellEventContract` for `POST /cells/events` in `packages/contracts/src/factory.contract.ts`
  - Kinds: `status | turn | foreground | finished | lost | restarted`
- Extend `FactoryEvent['type']` with `'agent'` and mount cell-authenticated `recordCellEventProcedure` at `POST /cells/events`
  - Publishes to SQLite outbox and streams over `GET /events` with monotonic `seq` and replay
- Add `'foreground'` to `herdr-core` event kinds with concise basename-only command extraction
- Wire `onEvent` in `cellDepsOf` via `createCellEventForwarder`
  - Redacts secrets with `redactSecrets`
  - Deduplicates consecutive identical `(kind, state, turn, detail)` per terminal address; clears on `finished`/`lost`
  - Tracks active `{ orderId, stationId }` in `loop.ts` and swallows transport errors
