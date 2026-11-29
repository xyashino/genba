---
title: Archive partial station logs on stop or abort and close stale issue
line: fast
priority: low
---

## Objective

Ensure `packages/cell/src/runtime/loop.ts` archives `.cell/<station>/` files even when a Cell is stopped or aborted mid-station so interrupted runs remain inspectable, and remove the already-resolved `issues/station-logs-lost-after-delivery.md` entry.

## Context

- `packages/cell/src/runtime/loop.ts` calls `archive(deps, assignment)` after `runStation(...)` finishes, copying `.cell/<station>/` and worktree hook logs to `.genba-local/runs/<orderId>/<stationId>/<jobId>/`.
- At `packages/cell/src/runtime/loop.ts:181`, catching `CellStopped` or `deps.signal.aborted` returns early before `archive(...)` runs, losing partial prompts and `step.log` for interrupted jobs.
- `issues/station-logs-lost-after-delivery.md` (listed in `issues/README.md`) is outdated because completed stations already archive logs before worktree removal.

## Out of scope

- Writing `summary.md` for aborted/incomplete jobs (summaries remain for delivered and escalated orders only).
- Changing how `report()` handles stopped Cells (a stopping Cell still must not call `/jobs/:id/complete`).

## Done when

- [ ] When `runStation` throws `CellStopped` or `deps.signal.aborted` is true in `packages/cell/src/runtime/loop.ts`, `archive(deps, assignment)` still runs (errors swallowed into timeline note) before returning without reporting completion
- [ ] `issues/station-logs-lost-after-delivery.md` is deleted and its row removed from `issues/README.md`
- [ ] Unit test in `packages/cell` verifies partial station logs are copied to `.genba-local/runs/` when a job is aborted mid-run and `/jobs/:id/complete` is not called
- [ ] One ADR entry added in `decisions/`
- [ ] `bun run ci:verify` passes
- [ ] `bun run nitpick:check` passes
