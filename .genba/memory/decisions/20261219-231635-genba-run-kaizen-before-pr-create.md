---
scope: genba
summary: Run kaizen only before PR creation with rollback on failure
why: Prevent stale memory commits before code changes or failed deliveries
date: 2026-12-19
sources:
  - packages/cell/src/runtime/station-deliver.ts
  - packages/cell/src/__tests__/memory-auto-update.test.ts
---

- Moved `runMemoryAutoUpdate` inside `runDeliverStation` after template checks, initial outgoing secret scanning, and order file removal.
- Restricted kaizen execution to deliveries where `deliversOf(job)` is true and `job.line.deliver.to === 'new-pr'`.
- Added post-kaizen secret scanning over commits added since `beforeMemorySha` before pushing.
- Added rollback via `resetHard` and `discardChanges` to `beforeMemorySha` when the post-kaizen secret scan, `pushBranch`, or `publishPr` fails.
  - Skips rollback when kaizen produced no new commit.
