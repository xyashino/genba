---
title: Add genba sync command and Factory PR outcome sync endpoint
line: standard
priority: medium
plan: phase-4-yield
---

## Objective

Add `genba sync [--json]` and a `POST /orders/sync-prs` Factory endpoint so `delivered` orders with a `prNumber` are synced with GitHub/GitLab and transitioned to `merged` or `closed` in local SQLite.

## Context

- `packages/contracts/src/enums.ts` already defines `ORDER_STATUSES` including `merged` and `closed`, and `PR_OUTCOMES` (`open`, `merged`, `closed`).
- `packages/factory` must never import `forge`, `git`, or `packages/cell` (`docs/architecture.md`), so Forge lookups happen in `apps/genba` via `deps.forgeOf(manifest).getPrStatus(root, prNumber)` and results are posted to Factory over loopback HTTP.
- `packages/contracts/src/orders.contract.ts`, `packages/factory/src/adapters/hono/routes/orders.route.ts`, and `packages/factory/src/application/ports/store.port.ts` (`listOrders`, `findOrder`, `updateOrder`) hold the existing order API and store methods.
- `apps/genba/src/cli/main.ts` routes CLI commands.

## Open decisions

- Orders whose PR is still `open`: leave untouched as `delivered`.
- Orders not in `delivered` state when `POST /orders/sync-prs` is called: skip without error and report them as unchanged.
- Daemon not running when `genba sync` is invoked: fail with the standard `requireDaemon` message (do not start a daemon just to sync).

## Out of scope

- Background polling inside `packages/factory` (Factory cannot call Forge).
- Computing OEE metrics (`genba stats` is a follow-up order depending on this one).

## Done when

- [ ] `packages/contracts/src/orders.contract.ts` exports `syncPrsContract` (`POST /orders/sync-prs`, input `{ updates: [{ slug, outcome: 'merged' | 'closed' }] }`, output `{ updated: [{ slug, status }], skipped: string[] }`)
- [ ] `packages/factory` adds a `sync-prs` procedure and route using `StorePort` only, transitioning `delivered` orders to `merged` or `closed` and emitting order-updated events
- [ ] `apps/genba` adds `genba sync [--json]` that lists `delivered` orders with `prNumber`, checks each via `forge.getPrStatus`, posts `merged`/`closed` results to `POST /orders/sync-prs`, and prints counts/list (plain text and `--json`)
- [ ] Black-box HTTP tests in `packages/factory` and unit tests in `apps/genba` cover `merged`, `closed`, `open` (skipped), and non-`delivered` orders
- [ ] One ADR entry added in `decisions/`
- [ ] `bun run ci:verify` passes
- [ ] `bun run nitpick:check` passes
