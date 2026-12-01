---
title: Order Lifecycle and Factory
summary: Parent gating, cascade cancel, incident rerun feedback, PR outcome sync, CI checks, and yield stats
paths:
  - packages/factory/**
  - packages/contracts/**
  - packages/cell/src/domain/ci.ts
  - apps/genba/src/cli/commands/sync.ts
  - apps/genba/src/cli/commands/checks.ts
  - apps/genba/src/cli/commands/stats.ts
  - docs/lines-and-roles.md
  - docs/boundaries.md
sources:
  - .genba/memory/decisions/20261129-215618-genba-add-cascade-cancel-wait-reason.md
  - .genba/memory/decisions/20261130-012934-genba-add-sync-command.md
  - .genba/memory/decisions/20261130-015654-genba-add-stats-command.md
  - .genba/memory/decisions/20261130-101341-genba-fix-incident-resolve-feedback.md
  - .genba/memory/decisions/20261130-101820-genba-add-checks-command.md
  - .genba/memory/decisions/20261201-002224-nitpick-simplify-rule-files.md
  - packages/cell/src/adapters/forge/gh.ts
  - docs/lines-and-roles.md
  - docs/boundaries.md
verifiedAt: 6bc2628
---
# Order Lifecycle and Factory

Full rules for retries and incidents: `docs/lines-and-roles.md`.

See [Index](./index.md), [Boundaries and Tooling](./boundaries-and-tooling.md), and [Forge Delivery and Safety](./forge-delivery-and-safety.md).

## Parent and Child Orders

- A child is claimable only when its parent is `delivered` or `merged` (`isParentReady` in `packages/factory/src/domain/schedule.ts`). A child of a `closed` parent stays `queued` and is never claimed.
- `order cancel` and incident resolve with `cancel` also cancel queued descendants at any depth (`packages/factory/src/application/orders/cancel-queued-descendants.ts`). Children of a blocked parent stay queued.
- List and get responses derive `waitingOn: { slug, status } | null` (`packages/factory/src/application/orders/waiting-on.ts`).

## Incident Resolution Feedback

- The first rerun station gets the written diagnosis, else the incident's diagnosis, else the incident summary as feedback (`packages/factory/src/application/procedures/incidents/resolve-incident.procedure.ts`).
- The summary fallback is not stored as the incident diagnosis. A written diagnosis is passed through `redactSecrets` first.

## After Delivery

- `genba sync` is what moves `delivered` orders to `merged` or `closed`. The CLI looks up the forge and posts results to `POST /orders/sync-prs`; Factory never calls the forge.
- Pitfall: `merged` is the PR state only; the base branch is not checked (`packages/cell/src/adapters/forge/gh.ts`). A stacked child PR merged into its parent branch after the parent reached `main` counts as merged, but its code is not on `main`. PR #68 did this: it targeted PR #67's branch and merged after #67. Check that a child's base is `main`, or that its commit is on `origin/main`.
- A failed forge lookup aborts the sync before the post. The endpoint skips orders that are no longer `delivered`.
- `genba checks` reports CI per delivered PR (`passing`, `failing`, `pending`, `none`, or `unknown` on lookup error). It changes no order status and exits non-zero on `failing` or `unknown`.
- `sync` and `checks` require a running daemon and do not start one. `genba queue` makes no forge calls.

## Yield Stats

- `genba stats` reads `GET /api/v1/factory/stats`, computed by the pure `computeStats` (`packages/factory/src/domain/stats.ts`).
- First-pass yield and autonomous rate cover `delivered`, `merged`, and `closed` orders. Merge rate is `merged / (merged + closed)`, so it depends on `genba sync` having run.
- First pass means no incidents and one attempt for each executed non-side step. Autonomous means no incident triaged to `supervisor`.
- A zero denominator gives `null` (`n/a` in the table).
- Token usage and cost are not included (`issues/usage-storage-and-cost-deferred.md`).
