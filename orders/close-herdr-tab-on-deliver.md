---
title: Close finished herdr tab when an order finishes delivering
line: standard
type: fix
priority: medium
---

## Objective

Close any lingering `finished` `herdr` tab when the `deliver` station completes so the last agent tab (typically `kaizen` / memory) does not stay open after an order is delivered and the queue goes idle.

## Context

- `packages/runners/src/herdr.ts` stores the last completed tab id in `let finished: string | undefined` (line 103) and only calls `closeTab(finished)` inside the next `start()` call (lines 204-206).
- Because `kaizen` runs inside `runDeliverStation` right before push/PR creation, its tab becomes `finished` and remains open indefinitely when no subsequent agent starts on that Cell (and in `--once` runs).
- `packages/runners/src/runner.port.ts` defines the `RunnerPort` interface implemented by `createHerdrRunner` and `createHeadlessRunner`.
- `packages/cell/src/runtime/loop.ts` calls `runDeliverStation` and knows when `job.stationId === DELIVER_STATION`.

## Verify first

- Check `packages/runners/src/runner.port.ts` to confirm the cleanest optional method on `RunnerPort` (e.g. `cleanup?(): Promise<void>` or `closeFinished?(): Promise<void>`).
- Check `packages/cell/src/runtime/context.ts` and `packages/cell/src/runtime/station-operator.ts` for how `RunnerPort` instances are accessed from `JobContext` / `CellDeps`.
- Check `packages/cell/src/runtime/loop.ts` for where `DELIVER_STATION` finishes (after `archiveOrNote` so logs are already captured).

## Requirements

- Add an optional `closeFinished?(): Promise<void>` method (or equivalent) to `RunnerPort` in `packages/runners/src/runner.port.ts`.
- Implement it in `createHerdrRunner` (`packages/runners/src/herdr.ts`): if `finished !== undefined`, call `closeTab(finished)` best-effort and reset `finished = undefined`.
- Call `closeFinished?.()` in `packages/cell/src/runtime/loop.ts` after `archiveOrNote` completes when `job.stationId === DELIVER_STATION` and the order finishes (passed).
- Keep existing behavior between non-final stations (the previous tab stays readable until the next station starts).
- Do not fail delivery if closing the `herdr` tab fails (log/note best-effort warning only).
- Add/update tests in `packages/runners/src/__tests__/herdr-runner.test.ts` and/or `packages/cell/src/__tests__/`.

## Out of scope

- Closing the tab when an order escalates or hits an incident (leaving it readable helps human triage).
- Closing the Cell's `logs` tab.

## Done when

- Delivering an order closes the lingering `finished` `herdr` tab (including `kaizen` / memory) after logs are archived.
- Non-final station transitions still keep the prior tab open until the next agent starts.
- A failing `herdr tab close` does not fail order delivery.
- `bun run check-types`, `bun run lint`, `bun run format:check`, and `bun run test` pass for touched packages.
