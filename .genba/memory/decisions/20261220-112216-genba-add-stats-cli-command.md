---
scope: genba
summary: Add genba stats command and GET /stats endpoint
why: Aggregate existing job cost, token, duration, and retry metrics per line, runner/model, and order without forge calls.
date: 2026-12-20
sources:
  - packages/contracts/src/factory.contract.ts
  - packages/factory/src/domain/stats.ts
  - packages/factory/src/application/procedures/factory/stats.procedure.ts
  - apps/genba/src/cli/commands/stats.ts
tags: [cli, factory, metrics, stats]
---

- Added `statsContract` in `packages/contracts/src/factory.contract.ts` with optional `line` and `since` query params and 400 `invalid` error response.
- Added `listJobs()` to `StorePort` and `createSqliteStore` to read jobs across orders without N+1 queries.
- Added pure `packages/factory/src/domain/stats.ts` with `parseSince` (`<n>m|h|d|w` or ISO date/datetime) and `computeStats`.
  - Partitions `jobs.status === 'failed'` into `envErrorJobs` vs `failedJobs` using `env_error` incidents matched by `(orderId, stepId, createdAt === job.finishedAt)`.
  - Uses null-safe sums for `durationMs`, `costUsd`, and token `usage`, and counts missing cost/usage jobs and retries (`attempt > 1`).
  - Returns totals, `byLine` (with `passRate`), `byRunnerModel`, and top 10 orders sorted by cost then duration.
- Added `statsProcedure` and mounted `GET /stats` on `factoryRoute`.
- Added `apps/genba/src/cli/commands/stats.ts` requiring a running daemon via `requireDaemon`, making zero forge calls, and omitting `code` under `--json`.
