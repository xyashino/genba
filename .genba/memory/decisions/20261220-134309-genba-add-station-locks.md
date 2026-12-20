---
scope: genba
date: 2026-12-20
summary: Add named station locks and maxConcurrency to line scheduler
why: Serialize heavy singleton services across concurrent orders without blocking unrelated stations or adding DB migrations
tags: [line, factory, scheduler]
---

- Added optional `locks` (default `[]`) and `maxConcurrency` (positive int) to `operatorStationSchema` and `inspectionStationSchema` in `packages/line/src/line.ts`
- Derived `heldLocks` (repo-wide across lines) and `runningByStation` (scoped per `line:stationId`) from `context.store.activeJobs()` inside `runnableOf` in `packages/factory/src/application/procedures/cells/claim-job.procedure.ts`
- Skipped ranked candidates whose next station shares a held lock or reached `maxConcurrency` while continuing to scan for unblocked orders
- Treated side stations (`mechanic`, `escalate`) and `deliver` as lock-free since they are absent from `line.stations`
- Released locks automatically when jobs complete, fail, or are requeued and leave `activeJobs()`
