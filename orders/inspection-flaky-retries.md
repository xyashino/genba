---
title: Add flakyRetries to inspection stations and record flakiness in stats
line: standard
type: feat
priority: high
---

## Objective

Allow inspection stations to declare `flakyRetries` so failed check commands are re-run deterministically before failing back to the LLM, and record commands that pass only on retry in evidence and stats.

## Context

- `packages/line/src/line.ts` defines `inspectionStationSchema` using `z.strictObject`: `{ id, kind: 'inspection', timeout, exec, onFail? }`.
- `packages/cell/src/runtime/station-inspection.ts` runs each command in `station.exec` sequentially via `runTracked(...)` and logs to `gate.log`. Its `finally` block calls `job.git.discardChanges(workspace.path)` when `!job.signal.aborted`.
- `packages/contracts/src/orders.contract.ts` defines `evidenceSchema` as `{ kind, name, commit }`.
- `packages/factory/src/domain/stats.ts` defines `computeStats(input: StatsInput)` reading `orders`, `jobs`, and `incidents` (not step evidence).
- `packages/factory/src/db/migrations/0003_step_evidence.sql` already exists for storing step evidence.

## Requirements

- In `packages/line/src/line.ts`:
  - Add `flakyRetries: z.number().int().min(0).default(0)` to `inspectionStationSchema`.
  - Keep `z.strictObject` strictness intact; reject negative or non-integer values.
- In `packages/contracts/src/orders.contract.ts`:
  - Extend `evidenceSchema` with optional `flaky: z.boolean().optional()` and `retries: z.number().int().min(0).optional()`.
- In `packages/cell/src/runtime/station-inspection.ts`:
  - Run each `command` up to `1 + station.flakyRetries` attempts.
  - Retry only when `end.kind === 'exited' && end.exitCode !== 0` and `!job.signal.aborted`. Do not retry timeouts or aborts.
  - Between retry attempts, call `await job.git.discardChanges(workspace.path)` so the retry starts from the same committed tree.
  - Append a clear marker line to `gate.log` before each retry and call `job.note('gate retry', command)`.
  - If a command passes after 1 or more retries, return `kind: 'passed'` with `flaky: true` and `retries` set on that command's evidence entry.
  - If a command fails on all attempts, return `kind: 'failed'` with the tail of `gate.log` covering the attempts.
- In `packages/factory/src/domain/stats.ts` (and its caller/contract):
  - Extend `StatsInput` with optional step evidence (or steps) so `computeStats` counts flaky checks without a DB migration.
  - Add `flakyChecks: number` to `StatsTotals` and `LineStats` in `packages/contracts/src/factory.contract.ts` and `computeStats`.

## Verify first

- Check `packages/factory/src/application/procedures/factory/stats.procedure.ts` and `StorePort` to confirm how step evidence is read from SQLite.
- Check `apps/genba/src/__tests__/stats.test.ts` and `packages/factory/src/domain/__tests__/stats.test.ts` for exact-shape assertions on `StatsBody`.
- Check if any existing tests assert exact shape of `evidence` objects on passed inspection steps.

## Open decisions

- Retry on `timeout` vs non-zero exit only | default: retry non-zero exit only (avoid doubling long timeouts).
- Whether `flakyChecks` counts unique commands or total flaky pass events | default: total flaky pass events recorded in step evidence.

## Out of scope

- Changing `onFail` retry semantics back to operator stations.
- Adding flaky-test quarantine or skip lists.
- Editing `.genba/lines/*.yml` to enable `flakyRetries` globally.

## Done when

- [ ] `parseLine` accepts `flakyRetries: 1` on `inspection` stations, defaults to `0`, and rejects negative or non-integer values
- [ ] A check command that exits non-zero once and exits `0` on retry passes the inspection station with `flaky: true` and `retries: 1` in its evidence entry
- [ ] A check command that fails on every attempt fails the station with `gate.log` tail containing both attempts
- [ ] A timed-out or aborted check command is not retried
- [ ] Worktree changes from a failed attempt are discarded before the retry runs
- [ ] `computeStats` reports `flakyChecks` in `totals` and `byLine`
- [ ] `bun run test`, `bun run lint`, `bun run check-types`, `bun run format:check`, and `bun run nitpick:check` pass
