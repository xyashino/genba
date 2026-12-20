---
title: Detect stuck or blocked agents in herdr-core runner
line: feature
type: feat
priority: high
---

## Objective

Surface observed `herdr-core` (`hc`) agent states (`working`, `idle`, `blocked`, `error`) in the Cell timeline/logs and fail fast when an agent enters `blocked` (for example, waiting on a trust dialog) instead of waiting out the full station timeout.

## Context

- `packages/runners/src/runner.port.ts` defines `RunnerPort` (`start`, `abort`, `wait`, optional `closeFinished?`).
- `packages/runners/src/herdr-core.ts` runs agents in persistent `hc` terminals.
- `hc get <id>` and `hc events` report observed agent status (`working`, `idle`, `blocked`, `error`).
- `packages/cell/src/runtime/loop.ts` writes timeline entries via `timelineLineOf` and handles station outcomes (`passed`, `failed`, `blocked`, `env_error`, `resolved`).
- Legacy `packages/runners/src/herdr.ts` (`"old"`) and `packages/runners/src/headless.ts` do not expose observed agent status and must remain untouched.

## Verify first

- Check exact `hc get --json <id>` and `hc events` JSON status field names and values (`working`, `idle`, `blocked`, `error`, plus any grace/startup states).
- Check `packages/runners/src/runner.port.ts` and `packages/runners/src/routing.ts` for how optional methods/callbacks are forwarded between `headless` and `pane` runners.
- Check `packages/cell/src/runtime/station-operator.ts` for where `runner.wait(handle)` is awaited and how station timeouts/aborts produce outcomes.

## Requirements

- Runner contract (`packages/runners/src/runner.port.ts`):
  - Add optional `AgentStatus = 'working' | 'idle' | 'blocked' | 'error'` type and optional callback/hook (for example `onStatus?: (status: AgentStatus, detail?: string) => void` on `RunSpec` or optional `observe?(handle, onStatus)` on `RunnerPort`).
  - Leave `createHerdrRunner` (`"old"`) and `createHeadlessRunner` unchanged (they simply omit it).
- `herdr-core` adapter (`packages/runners/src/herdr-core.ts`):
  - Emit status transitions (`working`, `idle`, `blocked`, `error`) from `hc events` / `hc get`.
  - Debounce or require a short configurable grace window (e.g. default `10s`) before treating `blocked` as terminal so brief UI transitions do not cause false positives.
  - Capture the terminal screen via `hc read --lines 500 <id>` when aborting on `blocked` so the dialog or prompt is visible in archived logs.
- Cell runtime (`packages/cell/src/runtime/`):
  - Log observed status transitions to the Cell timeline (via existing `timelineLineOf` / `note` helper).
  - On sustained `blocked` state, abort the handle cleanly and return a `blocked` station outcome with a concise redacted summary (including the last screen excerpt if safe) instead of waiting for timeout.
- Routing (`packages/runners/src/routing.ts`):
  - Forward the optional status method/callback to the owning runner cleanly.
- Tests:
  - Unit tests in `packages/runners/src/__tests__/herdr-core-runner.test.ts` covering `working -> blocked` transition, grace-window recovery (`blocked -> working`), and screen capture on `blocked`.
  - Cell test verifying `blocked` fails fast without waiting for timeout and writes a timeline entry.
  - Verify `"old"` and `headless` still behave identically with no status callback.

## Out of scope

- Auto-answering trust dialogs with `hc keys` (human escalation stays explicit).
- Changes to `packages/runners/src/herdr.ts` (`"old"`) or `packages/runners/src/headless.ts`.

## Done when

- Observed `herdr-core` status transitions appear in the Cell timeline/logs.
- A sustained `blocked` agent aborts early with archived screen logs instead of hitting the 30-minute timeout.
- Legacy `"old"` and `headless` runners remain unchanged and pass all tests.
- `bun run check-types`, `bun run lint`, `bun run format:check`, and `bun run test` pass for touched packages.
