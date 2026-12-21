---
scope: runners
summary: Support warm retries via herdr-core send and interrupt
why: Avoid cold-starting agent CLI processes on same-station retries during core runs while preserving cold fallback on failure
date: 2026-12-20
tags: [runners, herdr-core, cell, retries]
---

- Add optional `send?(handle, text)` and `interrupt?(handle)` to `RunnerPort`.
- Implement `send` and `interrupt` in `packages/runners/src/herdr-core.ts` using `hc send --json` (no `--force`) and `hc interrupt --json`.
  - Return `false` on unknown, aborted, dead, blocked, exited, or error responses.
- Forward optional `send` and `interrupt` in `createRoutingRunner`, returning `false` when the owning runner omits them.
- Add `MAX_WARM_RETRIES = 2`, `WarmSession`, and `WarmSessionHolder` in `packages/cell/src/runtime/context.ts` and export `raceEnd`.
- Own warm-session lifecycle in `packages/cell/src/runtime/loop.ts`.
  - Park live sessions across `inspection` stations.
  - Tear down before a different order, a different operator station, `mechanic`, `deliver`, `escalate`, stop signal, or loop exit.
- Reuse eligible live handles in `packages/cell/src/runtime/station-operator.ts` via `interrupt` then `send` without logging raw feedback text.
  - Fall back to cold `abort` + `start` when `send` is absent, returns `false`, or `MAX_WARM_RETRIES` is reached.
- Leave `packages/runners/src/herdr.ts` and `packages/runners/src/headless.ts` untouched.
