---
title: herdr-core event stream recovery and backoff
summary: Pitfalls for hc events spawn errors, reconnect backoff reset, missed snapshots, and safe fact payloads
paths:
  - packages/runners/src/herdr-core.ts
  - packages/runners/src/__tests__/herdr-core-runner.test.ts
  - packages/cell/src/runtime/deps.ts
sources:
  - packages/runners/src/herdr-core.ts
  - packages/runners/src/__tests__/herdr-core-runner.test.ts
  - packages/cell/src/runtime/deps.ts
  - .genba/memory/decisions/20261221-170547-runners-add-herdr-core-event-bridge.md
verifiedAt: 3ee0bcf
---

# herdr-core event stream recovery and backoff

In `createHerdrCoreRunner` (`packages/runners/src/herdr-core.ts`):

- Attach `child.once('error', notifyClose)` in `defaultEventStream()`. Without it, async `spawn()` errors (`ENOENT`, `EACCES`) emit unhandled `'error'` and crash the Cell instead of triggering fallback + reconnect.
- Reset `reconnectAttempts = 0` only in `handleEventLine()` after parsing a valid non-array JSON object line. Resetting right after `openEventStream()` causes immediate async disconnects to loop at `RECONNECT_BASE_MS` (`100ms`) forever instead of backing off to `RECONNECT_MAX_MS` (`2_000ms`).
- Snapshot lines (`{ seq, terminals }`) overwrite `lastSeq = msg.seq` (not `Math.max`) so a restarted `hc` server emitting lower sequence numbers does not drop new events.
- `missed` without inline `terminals` runs `hc ls --all --json --label genba=true` and marks omitted active runs as `lost` so `wait()` never hangs.
- `factPayloadOf()` whitelists `kind`, `address`, `seq`, `state`, `exitCode`, `signal`, `reason`, `status`, and `turn`; never forward `argv`, env vars, secrets, or prompts.
- `packages/cell/src/runtime/deps.ts` passes `signal` to `createHerdrCoreRunner` without wiring `onEvent` to `@repo/eda` or the SQLite outbox; outbox ingest waits for a loopback endpoint or `FactoryEvent` union extension.
- Tests inject fake `eventStream` controllers so no real `hc` process spawns in CI ([CI has no runner CLIs](../testing/no-runner-clis-in-ci.md)).
