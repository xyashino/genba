---
title: Add genba stats command and Factory OEE metrics endpoint
line: standard
priority: medium
depends_on: pr-merge-sync
plan: phase-4-yield
---

## Objective

Add `GET /factory/stats` in `packages/factory` and `genba stats [--json]` in `apps/genba` to report local OEE metrics (First-Pass Yield, Autonomous Rate, Merge Rate, and order status counts) from SQLite, completing Phase 4 in `docs/migration.md`.

## Context

- `docs/README.md` and `docs/migration.md` specify Phase 4 `genba stats`: First-Pass Yield, Autonomous Rate, and Merge Rate computed from local SQLite (usage storage and cost tracking remain deferred).
- `packages/factory/src/application/ports/store.port.ts` exposes `listOrders()`, `stepsOf(orderId)`, `jobsOf(orderId)`, and `listIncidents()`.
- `packages/contracts/src/factory.contract.ts` and `packages/factory/src/adapters/hono/routes/factory.route.ts` host factory-level contracts and routes.
- `pr-merge-sync` populates `merged` and `closed` order statuses needed for Merge Rate.

## Open decisions

- Rate definitions when denominator is 0: return `null` in JSON and `n/a` in table/text output (never `NaN` or `0%`).
- Metric formulas:
  - **First-Pass Yield**: share of `delivered | merged | closed` orders whose executed non-side steps each have `attemptsUsed === 1` and zero incidents.
  - **Autonomous Rate**: share of `delivered | merged | closed` orders with zero incidents escalated to `supervisor`.
  - **Merge Rate**: `merged / (merged + closed)`.

## Out of scope

- Token usage, model cost tracking, or budget caps (explicitly deferred in `docs/migration.md` and `issues/usage-storage-and-cost-deferred.md`).
- Calling Forge inside `genba stats` (users run `genba sync` first to refresh `merged`/`closed`).

## Done when

- [ ] `packages/contracts/src/factory.contract.ts` exports `factoryStatsContract` (`GET /factory/stats`) with order counts (`total`, `queued`, `running`, `blocked`, `delivered`, `merged`, `closed`, `cancelled`) and nullable rates (`firstPassYield`, `autonomousRate`, `mergeRate`)
- [ ] `packages/factory/src/domain/stats.ts` computes the OEE metrics as a pure function with unit tests covering zero-denominator (`null`), retries, mechanic-only recovery vs supervisor incidents, and merged/closed outcomes
- [ ] `packages/factory` wires `GET /factory/stats` procedure and route using `StorePort` and covers it with black-box HTTP tests
- [ ] `apps/genba` adds `genba stats [--json]` printing a clean summary table (with percentages or `n/a`) or raw JSON
- [ ] `docs/migration.md` marks Phase 4 as Done
- [ ] One ADR entry added in `decisions/`
- [ ] `bun run ci:verify` passes
- [ ] `bun run nitpick:check` passes
