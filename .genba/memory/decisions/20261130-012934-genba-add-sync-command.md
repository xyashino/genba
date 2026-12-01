---
scope: genba
date: 2026-11-30
summary: Add genba sync to record merged and closed PRs
why: Delivered orders stayed delivered after their PRs merged or closed, so the local queue never showed the outcome
---

- Add `genba sync [--json]`: checks each `delivered` order with a PR through the forge and posts `merged` or `closed` results
- Add `POST /orders/sync-prs` in Factory: moves `delivered` orders to `merged` or `closed`, sets `prOutcome` and `mergedAt`, emits order events
- Open PRs stay `delivered`; the endpoint reports orders that are not `delivered` as skipped
- A child of a parent closed unmerged stays `queued`: `closed` is not in the scheduler's parent-ready rule, so it is never claimed
- A forge lookup that fails aborts the sync before any write; rerunning `genba sync` records every outcome
- Forge lookups stay in `apps/genba`; Factory only receives results over loopback HTTP, so its import walls hold
- `genba sync` fails with the usual daemon message when no daemon runs and never starts one
