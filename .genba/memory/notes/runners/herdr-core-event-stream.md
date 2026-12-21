---
title: herdr-core event stream recovery and backoff
summary: Pitfalls for hc events spawn errors, reconnect backoff reset, missed snapshots, and safe fact payloads
paths:
  - packages/runners/src/herdr-core.ts
  - packages/runners/src/__tests__/herdr-core-runner.test.ts
  - packages/cell/src/runtime/deps.ts
  - packages/cell/src/runtime/loop.ts
  - packages/cell/src/__tests__/cell-events-bridge.test.ts
sources:
  - packages/runners/src/herdr-core.ts
  - packages/runners/src/runner.port.ts
  - packages/runners/src/__tests__/herdr-core-runner.test.ts
  - packages/cell/src/runtime/deps.ts
  - packages/cell/src/runtime/loop.ts
  - packages/cell/src/__tests__/cell-events-bridge.test.ts
  - .genba/memory/decisions/20261221-170547-runners-add-herdr-core-event-bridge.md
  - .genba/memory/decisions/20261221-213702-runners-add-blocked-agent-detection.md
  - .genba/memory/decisions/20261221-215008-genba-add-herdr-events-bridge.md
verifiedAt: e47a65b
---

# herdr-core event stream recovery and backoff

In `createHerdrCoreRunner` (`packages/runners/src/herdr-core.ts`):

- Attach `child.once('error', notifyClose)` in `defaultEventStream()`. Without it, async `spawn()` errors (`ENOENT`, `EACCES`) emit unhandled `'error'` and crash the Cell instead of triggering fallback + reconnect.
- Reset `reconnectAttempts = 0` only in `handleEventLine()` after parsing a valid non-array JSON object line. Resetting right after `openEventStream()` causes immediate async disconnects to loop at `RECONNECT_BASE_MS` (`100ms`) forever instead of backing off to `RECONNECT_MAX_MS` (`2_000ms`).
- Snapshot lines (`{ seq, terminals }`) overwrite `lastSeq = msg.seq` (not `Math.max`) so a restarted `hc` server emitting lower sequence numbers does not drop new events.
- `missed` without inline `terminals` runs `hc ls --all --json --label genba=true` and marks omitted active runs as `lost` so `wait()` never hangs.
- `factPayloadOf()` whitelists `kind`, `address`, `seq`, `state`, `exitCode`, `signal`, `reason`, `status`, `turn`, and `foreground` (`conciseForegroundOf()` strips arguments and keeps basename truncated to `64` chars); never forward `argv`, env vars, secrets, or prompts.
- Per-run `turn` (default `0`) and deduplicated `(status, turn, msg)` updates from `hc events` (`status`/`turn`), snapshot reconciliation, and `hc get --json` fallback feed `RunSpec.onStatus` (passed through by `routing.ts`, ignored by headless runs). `agentStatusOf()` accepts both object (`{ state | status, msg? }`) and flat-string `AgentStatus` (`working`, `idle`, `done`, `blocked`, `error`) payloads, ignoring unknown statuses and events after `aborted` or `ended`.
- `cellDepsOf()` (`packages/cell/src/runtime/deps.ts`) wires `onEvent` via `createCellEventForwarder` to `POST /cells/events` ([Order Lifecycle and Factory](../../knowledge/order-lifecycle.md)): ignores non-contract kinds (`created`, `removed`), redacts secrets with `redactSecrets`, deduplicates consecutive `(kind, state, turn, detail)` per terminal address (clearing on `finished`/`lost`), attaches active `{ orderId, stationId }` tracked in `loop.ts`, and swallows sync/async transport errors so telemetry never fails a station.
- Tests inject fake `eventStream` controllers so no real `hc` process spawns in CI ([CI has no runner CLIs](../testing/no-runner-clis-in-ci.md)).
