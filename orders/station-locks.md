---
title: Add named station locks and maxConcurrency in line scheduler
line: standard
type: feat
priority: high
depends_on: daemon-auto-port
---

## Objective

Let line definitions declare `locks` and `maxConcurrency` per station so heavy singleton services (for example `e2e-db`) serialize across concurrent orders while unrelated stations continue running in parallel.

## Context

- `packages/line/src/line.ts` validates line YAML using `z.strictObject`:
  - `operatorStationSchema`: `{ id, kind: 'operator', operator, inputs, onFail? }`.
  - `inspectionStationSchema`: `{ id, kind: 'inspection', timeout, exec, onFail? }`.
- `packages/factory/src/application/procedures/cells/claim-job.procedure.ts`:
  - `claimJob(context, cellId)` runs inside `context.store.transaction(...)`.
  - `runnableOf(context)` ranks candidates excluding orders with an active job and returns the first candidate with a non-null `nextStationId(...)`.
- Because `claimJob` already executes in one SQLite transaction, active jobs in `context.store.activeJobs()` represent all currently held locks with no extra DB table or migration.

## Requirements

- In `packages/line/src/line.ts`:
  - Add optional `locks: z.array(text).default([])` to both `operatorStationSchema` and `inspectionStationSchema`.
  - Add optional `maxConcurrency: z.number().int().min(1).optional()` to both station schemas.
  - Keep `z.strictObject` strictness intact; reject empty lock names and non-positive or non-integer `maxConcurrency`.
- In `packages/factory/src/application/procedures/cells/claim-job.procedure.ts`:
  - Inside `runnableOf(context)`, read `activeJobs = context.store.activeJobs()` once.
  - Derive:
    - `heldLocks: Set<string>` — union of `station.locks` across every active job's `(order.line, job.stationId)`.
    - `runningByStation: Map<string, number>` — count of active jobs keyed by `${order.line}:${job.stationId}`.
  - Skip a candidate if its next station:
    - declares any lock currently in `heldLocks`, or
    - declares `maxConcurrency` and `runningByStation.get(key) >= maxConcurrency`.
  - Continue scanning remaining ranked candidates so unrelated builds/unit tests are still claimed in parallel.
  - Handle side stations (`mechanic`, `escalate`) and `deliver` safely: they are not in `line.stations`, so they hold no declared locks and are not blocked by station lock lookup.
  - When a job finishes, fails, or is requeued after a crash, it leaves `activeJobs()`, releasing its locks automatically.

## Verify first

- Confirm `packages/factory/src/application/core/context.ts` and `StorePort` expose `activeJobs()` with `orderId` and `stationId` (and check whether `order.line` is looked up via `bySlug` or `ordersById`).
- Check if any `.genba/lines/*.yml` or line schema tests assert exact object shapes of parsed stations (since `locks: []` defaults on every station).

## Open decisions

- Lock scope across multiple lines in the same repo | default: `locks` names are repo-wide across lines (so two lines sharing `e2e-db` serialize); `maxConcurrency` is scoped per `(line, stationId)`.
- Whether to surface lock-wait reason in `genba` status/events | default: omit from this order; keep scheduler change minimal.

## Out of scope

- Database schema migrations or persistent lock tables.
- Cross-repo machine-wide locks.
- Slot/port-range leasing (separate order: `cell-resource-leases`).

## Done when

- [ ] `parseLine` accepts `locks: ['e2e-db']` and `maxConcurrency: 1` on both `operator` and `inspection` stations and rejects empty lock names or `maxConcurrency < 1`
- [ ] Two queued orders whose next station shares a lock name never run concurrently
- [ ] Two queued orders whose next station has `maxConcurrency: 1` never run concurrently
- [ ] While one order holds a lock, a lower-ranked order whose next station does not need that lock is still claimed and runs in parallel
- [ ] Completing, failing, or requeuing the lock-holding job releases the lock so the waiting order is claimed on the next call
- [ ] `bun run test`, `bun run lint`, `bun run check-types`, `bun run format:check`, and `bun run nitpick:check` pass
