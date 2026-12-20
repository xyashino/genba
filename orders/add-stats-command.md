---
title: Add genba stats command for cost, token, duration, and retry metrics
line: feature
type: feat
priority: high
---

## Objective

Add a `genba stats [--json] [--line <name>] [--since <duration|date>]` command and backing factory endpoint that aggregate existing job metrics (`costUsd`, `usage`, `durationMs`, `status`, `runner`, `model`, `attempt`) per order, line, and runner/model.

## Context

- `packages/factory/src/db/schema.ts` already stores `jobs.runner`, `jobs.model`, `jobs.durationMs`, `jobs.costUsd`, `jobs.usage` (`JobTokenUsage`: `inputTokens`, `outputTokens`, `cacheReadTokens`, `cacheWriteTokens`), `jobs.attempt`, `jobs.status`, and `jobs.startedAt` (added in `packages/factory/src/db/migrations/0004_job_metrics.sql`).
- `packages/contracts/src/factory.contract.ts` and `packages/factory/src/adapters/hono/routes/factory.route.ts` define factory-level endpoints.
- `packages/factory/src/adapters/hono/routes/orders.route.ts` mounts `/orders` routes via `honoAdapter`.
- `apps/genba/src/cli/main.ts` dispatches CLI commands and lists them in `USAGE`.
- `apps/genba/src/cli/commands/sync.ts` and `apps/genba/src/cli/commands/checks.ts` show the pattern for daemon-backed read commands that require a running daemon via `requireDaemon(deps)`.

## Verify first

- Check `packages/factory/src/application/ports/store.port.ts` and `packages/factory/src/adapters/sqlite/store.ts` to confirm whether a method listing jobs across orders already exists or needs to be added.
- Check `packages/factory/src/adapters/hono/routes/factory.route.ts` to follow existing route naming and contract conventions.
- Check whether `.genba/memory/decisions/` requires an ADR for this repo and add one if needed.

## Requirements

- Add a Zod contract (e.g. `statsContract`) in `packages/contracts/src/factory.contract.ts` (or a new `stats.contract.ts` matching repo conventions) with optional `line` and `since` query filters.
- Add a read-only factory procedure and route (e.g. `GET /stats`) returning:
  - Totals: order counts by status, job count, passed/failed/env_error job counts, retry count (`attempt > 1`), total duration ms, total `costUsd` (null-safe sum), total token usage sums, and count of jobs missing cost/usage data.
  - Breakdown by `line` (orders, delivered/merged/closed/blocked, pass rate, retries, duration, cost, tokens).
  - Breakdown by `runner` and `model` (jobs, failures, duration, cost, tokens).
  - Top orders by cost/duration (bounded list, e.g. top 10).
- Add `apps/genba/src/cli/commands/stats.ts` and wire `stats [--json] [--line <name>] [--since <iso|duration>]` in `apps/genba/src/cli/main.ts` and `USAGE`.
- Require a running daemon (same pattern as `sync` and `checks`); do not auto-start one.
- Text output shows a compact summary table; `--json` emits the contract payload without `code`.
- Make zero forge calls.

## Out of scope

- Backfilling historical runs from `.genba-local/runs/`.
- Live/streaming dashboards or web UI.
- Changing how runners report `costUsd` or `usage`.

## Done when

- `genba stats` and `genba stats --json` work against a running daemon, including when `jobs` is empty or has null `costUsd`/`usage`.
- `--line` and `--since` filter both totals and breakdowns accurately.
- Unit/integration tests cover empty DB, mixed null/non-null metrics, retries, and filtering.
- `bun run check-types`, `bun run lint`, `bun run format:check`, and `bun run test` pass for touched packages.
