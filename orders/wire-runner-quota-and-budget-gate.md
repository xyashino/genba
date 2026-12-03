---
title: Wire runner quota probes and budget gate into job claiming
line: feature
priority: medium
plan: hardening
---

## Objective

Wire live runner quota reporting from Cells into `POST /cells/claims`, enforce `defaults.minRemainingUsagePct` in the Factory scheduler using `checkRunnerQuota`, and add optional per-order USD budget caps.

## Context

- `packages/cell/src/domain/quota.ts` already implements `checkRunnerQuota` and `DEFAULT_MIN_REMAINING_USAGE_PCT`.
- `packages/contracts/src/jobs.contract.ts` already defines `runnerQuotaSchema`, `claimJobContract.in.body.quotas`, and `claimJobContract.out[200].blockedReason: 'insufficient_usage'`.
- `packages/line/src/manifest.ts` already defines `defaults.minRemainingUsagePct` (default `10`).
- Currently `packages/cell/src/runtime/loop.ts` sends no `quotas` in `POST /cells/claims`, and `packages/factory/src/application/procedures/cells/claim-job.procedure.ts` ignores `body.quotas` (`issues/quota-gate-has-no-source.md`).

## Verify first

- Check which installed runner CLIs expose a non-interactive quota/usage command (e.g. `agy` `/usage` or CLI subcommand, `claude` usage endpoint/status, `codex`, `copilot`) and verify exit code and output format.
- Check `packages/factory/src/application/procedures/cells/claim-job.procedure.ts` and `packages/contracts/src/jobs.contract.ts` (including `costUsd` on `jobs` if PR #72 is merged) to see how candidate stations and job costs are inspected before claiming.

## Requirements

- Add an optional `probeQuota?(): Promise<RunnerQuota | null>` method to `RunnerAdapter` (`packages/cell/src/adapters/runners/runner.ts`) and `RunnerCatalogPort` (`packages/cell/src/ports/runner.port.ts`), implementing probes for every runner that exposes non-interactive quota data and returning `null` (unknown, never zero) for runners that do not.
- Cache quota probes in `packages/cell/src/runtime/loop.ts` with a short TTL (e.g. 60s) and send collected `quotas` on `POST /cells/claims`.
- In `packages/factory/src/application/procedures/cells/claim-job.procedure.ts`, check `checkRunnerQuota` against `defaults.minRemainingUsagePct` for the candidate station's runner before claiming; when blocked, skip claiming and return `{ code: 200, assignment: null, blockedReason: 'insufficient_usage' }`.
- Add an optional `defaults.maxOrderCostUsd` field in `packages/line/src/manifest.ts`: when set and an order's recorded job costs (`costUsd`) reach or exceed the cap, open an incident instead of claiming another agent job. Unknown cost must never count as zero.
- Remove `issues/quota-gate-has-no-source.md` (and `issues/usage-storage-and-cost-deferred.md` if budget caps are complete) and update `issues/README.md`.

## Open decisions

- Quota probe TTL: default `60_000` ms so idle polling (`500` ms) does not hammer runner CLIs.
- When a runner has no quota probe: default is to treat quota as unknown (`allowed: true`), never as `0%`.

## Out of scope

- Estimating USD cost from token counts for runners that do not natively report cost.
- Multi-machine shared quota aggregation across Hub.

## Done when

- Black-box tests in `packages/factory/test/blackbox/server.test.ts` prove `POST /cells/claims` returns `blockedReason: 'insufficient_usage'` when a runner's remaining quota is below `minRemainingUsagePct`, and allows claiming when above or unknown.
- Tests prove an order exceeding `defaults.maxOrderCostUsd` stops claiming further agent jobs and escalates/blocks cleanly.
- Unit tests in `packages/cell/src/__tests__/runners.test.ts` cover quota probe parsing and fallback to `null` on failure.
- `issues/quota-gate-has-no-source.md` is removed from `issues/` and `issues/README.md`.
- `bun run test`, `bun run lint`, `bun run check-types`, `bun run format:check`, and `bun run nitpick:check` pass.
- One ADR entry is added in `.genba/memory/decisions/`.
