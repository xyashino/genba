---
scope: runners
summary: Fail fast on blocked agents and log status transitions
why: Autonomous runs should abort promptly on blocked prompts instead of waiting for station timeout
date: 2026-12-21
sources:
  - packages/runners/src/runner.port.ts
  - packages/runners/src/herdr-core.ts
  - packages/cell/src/runtime/context.ts
  - packages/cell/src/runtime/station-operator.ts
tags: [herdr-core, blocked, timeline, cell]
---

- Add `AgentStatus`, `AgentStatusEvent`, and optional `RunSpec.onStatus` callback forwarded by `routing.ts` and ignored by headless runs
- Track per-run `turn` and deduplicated `(status, turn, msg)` in `herdr-core` from `hc events`, snapshot reconciliation, and `hc get` fallback
- Support both object and flat-string `status` payloads while ignoring unknown statuses and events after abort or end
- Extend `ProcessEnd` and `raceEnd` / `runTracked` with a `blocked` signal carrying `turn` and optional `msg`
- Log redacted `agent status` transitions via `job.note` and rebind `onStatus` on warm retries via `WarmSession.setStatusHandler`
- Debounce `blocked` for 3000ms, cancel if status recovers, and abort before reading `step.log` so screen tail is included
  - `turn === 0`: return `env_error` with redacted tail to skip Mechanic
  - `turn > 0`: return `blocked` with redacted tail for Draft PR and Andon handoff
