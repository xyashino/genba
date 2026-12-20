---
scope: genba
summary: Add flakyRetries to inspection stations and record flakiness in stats
why: Re-run non-zero gate checks deterministically before failing back to LLM and track flaky pass events in stats
date: 2026-12-20
tags: [inspection, stats, reliability]
sources:
  - packages/line/src/line.ts
  - packages/cell/src/runtime/station-inspection.ts
  - packages/contracts/src/orders.contract.ts
  - packages/contracts/src/factory.contract.ts
  - packages/factory/src/domain/stats.ts
---

- Add `flakyRetries` (int >= 0, default 0) to strict `inspectionStationSchema`.
- Extend `evidenceSchema` with optional `flaky` boolean and `retries` int >= 0.
- Retry failed inspection commands up to `1 + flakyRetries` on non-zero exit when not aborted; never retry timeouts or aborts.
  - Discard worktree changes before each retry, log retry marker to `gate.log`, and call `job.note('gate retry', command)`.
  - Mark evidence with `flaky: true` and `retries` when command passes on retry.
- Add `listSteps()` to `StorePort` and sqlite store, pass steps to `computeStats`, and report `flakyChecks` in `totals` and `byLine`.
  - No DB migration needed because `order_steps.evidence` already exists.
