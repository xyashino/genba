---
scope: runners
summary: Subscribe to hc events in herdr-core runner and emit FACT payloads
why: Replace 200ms polling with event-driven wait resolution and clean stream recovery for core runs
date: 2026-12-21
---

- Added `HerdrCoreFactKind`, `HerdrCoreFactStatus`, `HerdrCoreFactPayload`, `HerdrCoreFactEvent`, and `HerdrCoreEventStream` types in `packages/runners/src/herdr-core.ts`.
- Extended `HerdrCoreDeps` with optional `onEvent`, `signal`, `eventStream`, `createId`, and `now`.
- Subscribed lazily once per runner instance to `hc events --json --label genba=true` and tore down on `closeFinished()` (when idle) or abort signal.
  - Normalized `created`, `status`, `turn`, `finished`, `lost`, `restarted`, and `removed` events into UTC `[FACT]_HERDR_*` payloads without env vars, secrets, prompts, or `argv`.
  - Ignored `heartbeat`, `keep`, `title`, `labels`, `size`, `doc`, malformed NDJSON lines, and stale `seq` values.
  - Recovered from `missed` events via `hc ls --all --json --label genba=true` snapshot (marking missing active runs as `lost`).
  - Reset `lastSeq` from fresh snapshots on reconnect and reconnected with bounded backoff after unexpected disconnects.
- Replaced the 200ms `wait()` polling loop with event-driven resolution, keeping bounded `hc get --json` fallback only while the event stream is disconnected.
- Forwarded `signal` in `packages/cell/src/runtime/deps.ts` without adding `@repo/eda` or `@repo/factory` deps to `@repo/cell`.
  - Event outbox ingest wiring is deferred until a loopback ingest endpoint or `FactoryEvent` union extension exists.
- Added unit tests covering event-driven `wait()`, normalized payloads, `missed` recovery, disconnect reconnect/fallback, malformed line tolerance, and lazy lifecycle teardown.
