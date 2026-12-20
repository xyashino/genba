---
title: Bridge herdr-core events into @repo/eda and factory outbox
line: feature
type: feat
priority: medium
---

## Objective

Subscribe to `herdr-core` (`hc events` / `events.subscribe`) inside the `herdr-core` adapter and emit normalized `FACT` events into `@repo/eda` and the SQLite events outbox, replacing polling loops for `"core"` runs.

## Context

- `packages/runners/src/herdr-core.ts` manages persistent `hc` terminals.
- `hc events` (`events.subscribe` in OpenRPC) emits ordered fact changes (`created`, `lost`, `restarted`, `keep`, `finished`, `removed`, `status`, `turn`, `title`, `labels`, `size`, `doc`) with 15s heartbeats and `missed` + snapshot recovery.
- `packages/eda/src/eda.ts` (`@repo/eda`) and the SQLite `events` outbox in `packages/factory` are already merged on `main`.
- `packages/factory/src/application/ports/event-bus.port.ts` defines the existing `EventBus` port.
- Legacy `packages/runners/src/herdr.ts` (`"old"`) must remain untouched.

## Verify first

- Check the exact outbox event shape in `packages/factory/src/db/schema.ts` and `packages/factory/src/adapters/` before wiring `herdr-core` events into `@repo/eda`.
- Check exact newline-delimited JSON event format emitted by `hc events` (including `heartbeat`, `missed`, and terminal `finished`/`status`/`lost`/`restarted` payloads).
- Check `packages/runners/package.json` dependencies and ESLint boundaries before deciding whether the event bridge lives in `packages/runners` (emitting typed events via a callback port) and is wired to `@repo/eda` in `packages/cell` / `packages/factory`.

## Requirements

- Define a small, runtime-agnostic event type/callback in `packages/runners/src/herdr-core.ts` (or `runner.port.ts`) for normalized terminal fact events: `created`, `status`, `turn`, `finished`, `lost`, `restarted`, `removed`.
- Inside `createHerdrCoreRunner`:
  - Subscribe to `hc events` once per runner instance (lazy on first `start`, torn down on `closeFinished` / abort signal) instead of running a 200ms `POLL_MS` loop.
  - Handle stream disconnects, `missed` events (triggering a fresh `hc list` snapshot), and malformed lines gracefully without crashing the Cell.
  - Keep a bounded fallback `hc get` check only if the event stream dies unexpectedly during `wait()`.
- Normalize `hc` events into UTC timestamped `FACT` payloads matching `orders/factory-events-outbox-and-eda-bus.md` conventions (`id`, `occurredAt`, `type`, `payload`).
- Never pass secrets, env vars, or raw prompt contents in emitted event payloads.
- Do not add `node:*`/`bun:*`/`hono`/`react` imports into `@repo/eda`, and do not leak RxJS imports into `packages/factory/src/domain/` or `application/procedures/`.
- Add unit tests in `packages/runners/src/__tests__/herdr-core-runner.test.ts` covering:
  - `finished` event resolving `wait()` without polling.
  - `status` / `turn` / `lost` / `restarted` event emission.
  - `missed` event recovery and reconnect after stream drop.
  - Malformed event line ignored cleanly with no crash.

## Out of scope

- Removing polling from legacy `packages/runners/src/herdr.ts` (`"old"`).
- `apps/web` UI rendering of terminal events.
- Shell/webhook event hooks in `.genba/config.json`.

## Done when

- `createHerdrCoreRunner` consumes `hc events` directly to resolve `wait()` and emit normalized fact events.
- Disconnected or `missed` event streams recover cleanly without hanging `wait()`.
- Legacy `"old"` and `headless` runners remain unchanged.
- `bun run check-types`, `bun run lint`, `bun run format:check`, and `bun run test` pass for touched packages.
