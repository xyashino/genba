---
scope: runners
summary: Add conditional idle send and silent idle auto-nudge
why: Prevent silent idle agents from burning station timeout and avoid mid-turn input collisions on warm retries
date: 2026-12-21
sources:
  - packages/runners/src/runner.port.ts
  - packages/runners/src/herdr-core.ts
  - packages/runners/src/routing.ts
  - packages/cell/src/runtime/context.ts
  - packages/cell/src/runtime/station-operator.ts
tags: [herdr-core, runners, cell, warm-retry]
---

- Add optional `SendOptions` (`{ ifStatus?: 'idle' | 'working' }`) to `RunnerPort.send`.
- Forward `--if <status>` in `herdr-core` `send` and forward `options` in `createRoutingRunner`.
- Verify `hc send --json --if idle` returns exit 0 on `idle` and exit 10 (`status_mismatch`) on `working`, `done`, and unreported status.
- Nudge agents once after `IDLE_NUDGE_SETTLE_MS` (5s) when `turn > 0` transitions to `idle` or `done` without an accepted report.
  - Use `{ ifStatus: 'idle' }` for `idle` and plain `send` for `done` because `hc` rejects `--if idle` on `done`.
  - Log `agent idle nudge` when sent and fail early as `failed` if the agent returns to `idle` or `done` again after another settle delay.
- Track `lastStatus` on `WarmSession` and prefer conditional `send` with `{ ifStatus: 'idle' }` before falling back to `interrupt` plus plain `send`.
