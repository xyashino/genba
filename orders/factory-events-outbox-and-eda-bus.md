---
title: Add SQLite events outbox and RxJS @repo/eda event bus adapter
line: feature
type: feat
priority: high
---

## Objective

Add a durable SQLite `events` outbox table in `packages/factory`, back the `EventBus` port with an `@repo/eda` RxJS adapter that isolates subscriber errors, and support SSE replay via `Last-Event-ID` or `?since=<seq>` on reconnect.

## Context

- `packages/factory/src/application/core/context.ts`:
  - Defines `FactoryEvent` (`type`, `at`, optional `order`, `station`, `status`, `detail`) and `FactoryContext.publish`.
- `packages/factory/src/application/ports/event-bus.port.ts`:
  - Defines `EventBus` with `publish(event: FactoryEvent): void` and `subscribe(listener: (event: FactoryEvent) => void): () => void`.
- `packages/factory/src/adapters/memory/event-bus.adapter.ts`:
  - `createEventBus()` dispatches in-memory via a `Set` with no persistence and no per-listener error isolation.
- `packages/factory/src/bootstrap/transport.ts`:
  - `createFactoryCore()` creates `store = createSqliteStore(dbPath)` and `events = createEventBus()`, wiring `publish: events.publish`.
- `packages/factory/src/adapters/sqlite/store.ts`:
  - Opens SQLite via `openGenbaDb(sqlitePath)` and exposes CRUD helpers over `orders`, `orderSteps`, `jobs`, and `incidents`.
- `packages/factory/src/db/schema.ts`:
  - Defines `orders`, `orderSteps`, `jobs`, and `incidents`, exported as `schema`.
- `packages/factory/src/db/migrations.ts` and `packages/factory/src/db/migrations/meta/_journal.json`:
  - Latest migration is `0005_order_type` (`idx: 4`).
- `packages/factory/src/adapters/hono/routes/events.route.ts`:
  - Streams live SSE events from `ctx.events.subscribe(...)`, ignores `Last-Event-ID` and query params, does not set SSE `id:`, and swallows write errors via `.catch(() => undefined)`.
- `packages/factory/eslint.config.mjs`:
  - Enforces that `src/domain/` and `src/application/` never import from `adapters/`, `hono`, or `db/`.
- `packages/factory/package.json`:
  - Does not currently list `@repo/eda` in `dependencies`.

## Requirements

- SQLite `events` outbox table in `packages/factory/src/db/schema.ts`:
  - Add `events` table with columns:
    - `seq`: integer primary key autoincrement (monotonic replay cursor)
    - `id`: text not null (unique event id)
    - `type`: text not null (`FactoryEvent['type']`)
    - `payload`: text (`mode: 'json'`) storing the serialized event payload
    - `occurredAt`: text not null (UTC ISO timestamp matching `FactoryEvent.at`)
  - Export `events` inside `schema`.
  - Add migration `0006_<name>.sql` under `packages/factory/src/db/migrations/`, update `packages/factory/src/db/migrations/meta/_journal.json` (`idx: 5`), and wire the SQL import into `packages/factory/src/db/migrations.ts`.
- Store/outbox persistence:
  - Expose minimal outbox operations through the store port/adapter (append event returning its assigned `seq`, and read events with `seq > sinceSeq` ordered by `seq` asc with an optional limit).
  - Persist each `FactoryEvent` row in SQLite before or together with reactive dispatch so daemon restarts never drop events.
- `@repo/eda` event bus adapter in `packages/factory/src/adapters/`:
  - Add `@repo/eda` adapter implementing the `EventBus` port using `createEda` from `packages/eda/src/eda.ts`.
  - Keep `packages/factory/src/domain/` and `packages/factory/src/application/procedures/` free of RxJS and `@repo/eda` imports.
  - Wire the adapter in `packages/factory/src/bootstrap/transport.ts` in place of the in-memory-only bus (keeping the in-memory adapter only if needed by tests, or updating affected tests).
- Error isolation and logging:
  - Replace silent swallowing / uncaught throws on stream or subscriber errors with an `onError` logging callback and per-subscriber isolation so a broken subscriber never crashes Factory or stops other listeners from receiving events.
  - Preserve SSE teardown on client disconnect without leaking subscriptions or timers.
- SSE replay on reconnect in `packages/factory/src/adapters/hono/routes/events.route.ts`:
  - Emit each SSE frame with `id: String(seq)` alongside `event` and `data`.
  - Parse `Last-Event-ID` header or `?since=<seq>` query parameter (validate as non-negative integer; reject or ignore invalid values consistently and document the choice).
  - On connect with a valid cursor, replay persisted rows with `seq > cursor` in ascending `seq` order before/seamlessly with live subscription so no event is dropped or duplicated across the replay-to-live handoff.
  - Without a cursor, keep live-only behavior starting with `: connected\n\n`.

## Verify first

- Check whether `packages/eda` (`packages/eda/src/eda.ts` exporting `createEda`) exists in the workspace before implementing; it is not present in the current checkout (`packages/` has no `eda/` directory). If missing, stop and coordinate adding `@repo/eda` first or confirm its exact API signature.
- Check `packages/factory/src/application/ports/store.port.ts` and all in-memory/mock `StorePort` implementations in tests before adding outbox methods.
- Check existing event bus and SSE route tests in `packages/factory/src/` and `packages/factory/test/` to see current assertions on event shape and `events.route.ts`.
- Check `packages/factory/eslint.config.mjs` to confirm no extra rule change is needed to keep RxJS/`@repo/eda` out of `domain/` and `application/procedures/`.

## Open decisions

- `Last-Event-ID` vs `?since=<seq>` precedence | default: `Last-Event-ID` header wins if both are present and valid; `?since=<seq>` is used otherwise.
- Invalid cursor (`NaN`, negative, non-integer) | default: return `400 Bad Request` for explicit invalid `?since=`, or ignore malformed `Last-Event-ID`? Default: return `400` on invalid `?since=` and ignore unparseable `Last-Event-ID` (treat as live-only).
- Replay batch limit | default: bounded page/limit (e.g. cap single replay query or stream in chunks) to avoid unbounded memory usage on large backlogs.
- `EventBus` port signature | default: keep `publish(event: FactoryEvent): void` and `subscribe(listener)` compatible with existing callers, or carry optional `seq` internally/on the emitted envelope for SSE `id:`.

## Out of scope

- `apps/web` UI changes or client-side reconnect logic.
- Shell or webhook event hooks.
- Autoscaling driven by events.
- Merge train workflows.

## Done when

- [ ] `events` table exists in `packages/factory/src/db/schema.ts` with `seq` (integer PK autoincrement), `id`, `type`, `payload` (JSON), and `occurredAt`, plus migration `0006_*` wired into `migrations.ts` and `meta/_journal.json`
- [ ] Published `FactoryEvent` items are persisted to SQLite before/with dispatch and survive a factory store reopen
- [ ] An `@repo/eda`-backed adapter implements `EventBus` in `packages/factory/src/adapters/` with zero RxJS or `@repo/eda` imports under `src/domain/` or `src/application/procedures/`
- [ ] A throwing subscriber invokes `onError` and does not prevent other subscribers or Factory from continuing
- [ ] SSE responses include `id: <seq>`, and reconnecting with `Last-Event-ID` or `?since=<seq>` replays missed events in ascending `seq` order without gaps or duplicates
- [ ] `bun run test`, `bun run lint`, `bun run check-types`, `bun run format:check`, and `bun run nitpick:check` pass
