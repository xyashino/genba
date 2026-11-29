---
title: Cascade cancel to queued children and show parent wait reason in queue
line: standard
priority: medium
---

## Objective

Stop child orders from silently waiting forever when their parent dies: cancelling an order cascades `cancelled` to its `queued` descendant orders, and `genba queue` / `genba order <slug>` show the parent wait reason when a queued order is waiting on a `blocked`, `running`, or `queued` parent.

## Context

- `issues/child-order-waits-on-dead-parent.md` documents that `packages/factory/src/domain/schedule.ts` only claims a child once its parent is `delivered` or `merged`, while `genba queue` shows the child as `queued` with no explanation.
- `packages/factory/src/application/procedures/orders/cancel-order.procedure.ts` cancels a single order without touching its children.
- `packages/factory/src/application/procedures/orders/list-orders.procedure.ts` and `get-order.procedure.ts` serve order data to `apps/genba/src/cli/commands/orders.ts` (`runQueue`, `runOrder`).

## Open decisions

- Cancelling a parent with `queued` descendants: cascade `cancelled` recursively to `queued` children, or leave them `queued`? Default: cascade `cancelled` recursively to `queued` descendants (never touch already `delivered`, `merged`, or `running` children).
- Blocked parent (recoverable via `genba incident resolve`): keep children `queued` and display `waiting on <parentSlug> (<parentStatus>)` in `genba queue` and `genba order <slug>`.
- Incident resolution `cancel`: when an incident is resolved with `cancel`, apply the same cascade to `queued` descendants.

## Out of scope

- Changing claim eligibility rules in `packages/factory/src/domain/schedule.ts` (children still require parent `delivered` or `merged`).
- Adding new database migrations or columns (wait reason is derived from `parentSlug` and the parent's current status).

## Done when

- [ ] `packages/factory/src/application/procedures/orders/cancel-order.procedure.ts` (and incident `cancel` resolution) recursively cancels `queued` descendant orders whose `parentSlug` chains to the cancelled order
- [ ] `genba queue` and `genba order <slug>` show the parent wait reason (e.g. `waiting on <parentSlug> (blocked)`) for any `queued` order whose parent is not yet `delivered` or `merged`
- [ ] `issues/child-order-waits-on-dead-parent.md` is deleted and its row removed from `issues/README.md`
- [ ] Black-box tests in `packages/factory` and `apps/genba` cover recursive cancel cascade (multi-level chain), blocked parent preserving queued children, and wait reason display in `queue`/`order`
- [ ] One ADR entry added in `decisions/`
- [ ] `bun run ci:verify` passes
- [ ] `bun run nitpick:check` passes
