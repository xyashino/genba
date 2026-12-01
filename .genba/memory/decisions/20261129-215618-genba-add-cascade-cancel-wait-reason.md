---
scope: genba
summary: Cascade cancel to queued children and show parent wait reason in queue
why: Queued children of a cancelled or blocked parent waited forever with no reason shown
date: 2026-11-29
---

- Cancel queued descendants recursively (any depth, via `parentSlug`) on `genba order cancel` and on incident resolve with `cancel`, in `packages/factory/src/application/orders/cancel-queued-descendants.ts`
- Keep queued children of a blocked parent queued; claim eligibility unchanged (child still needs parent `delivered` or `merged`)
- Derive `waitingOn: { slug, status } | null` for queued orders whose parent is not `delivered` or `merged`, in list and get responses (`waitingOnOf`, `waitingOnSchema`)
- Show `waiting on <parentSlug> (<parentStatus>)` in `genba queue` STATUS and `genba order <slug>` header
- Delete `issues/child-order-waits-on-dead-parent.md` and its index row
