---
title: herdr-core conditional send (--if) status matching
summary: hc send --json --if idle exits 0 only on idle and exits 10 (status_mismatch) on working, done, and unreported status
paths:
  - packages/runners/src/herdr-core.ts
  - packages/runners/src/runner.port.ts
  - packages/runners/src/routing.ts
  - packages/cell/src/runtime/station-operator.ts
sources:
  - packages/runners/src/herdr-core.ts
  - packages/runners/src/runner.port.ts
  - packages/runners/src/routing.ts
  - packages/runners/src/__tests__/herdr-core-runner.test.ts
  - packages/cell/src/runtime/station-operator.ts
  - .genba/memory/decisions/20261221-214205-runners-add-idle-nudge-and-warm-send.md
verifiedAt: 0e00c27
---

# herdr-core conditional send (`--if`) status matching

`RunnerPort.send(handle, text, options?: SendOptions)` accepts optional `{ ifStatus?: 'idle' | 'working' }`. `createHerdrCoreRunner` forwards `--if <status>` to `hc send --json`; `createRoutingRunner` forwards `options` to the owning runner.

- `hc send --json --if idle` returns exit `0` when terminal status is `idle`.
- It returns exit `10` with JSON error `kind: 'status_mismatch'` (nothing typed) when terminal status is `working`, `done`, or unreported. `herdr-core.ts` returns `false` on any non-zero exit code.
- Do **not** pass `{ ifStatus: 'idle' }` when nudging a terminal whose status is `done`; use plain `send` so the nudge is actually delivered.
- For warm retries, prefer `{ ifStatus: 'idle' }` when `WarmSession.lastStatus === 'idle'` to skip `interrupt`; if rejected (`false`) or status is not `idle`, fall back to `interrupt` + plain `send`.
