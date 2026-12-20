---
title: Support warm retries via herdr-core send and interrupt
line: feature
type: feat
priority: medium
---

## Objective

When a fast guard or inspection check fails during a `"core"` run, send the feedback directly into the same live `herdr-core` terminal via `hc send` (using `hc interrupt` if still working) instead of killing and cold-starting a new agent CLI process on every retry.

## Context

- `packages/runners/src/runner.port.ts` defines `RunnerPort` (`start`, `abort`, `wait`, optional `closeFinished?`).
- `packages/runners/src/herdr-core.ts` runs interactive agents inside persistent `hc` terminals.
- `hc send <id> <text>` (and `--wait`) pastes feedback into a live terminal; `hc interrupt <id>` stops the current turn without killing the process.
- `packages/cell/src/runtime/station-operator.ts` and `packages/cell/src/runtime/loop.ts` run station attempts and handle retries with feedback.
- Legacy `packages/runners/src/herdr.ts` (`"old"`) and `packages/runners/src/headless.ts` keep cold retries automatically when `send?` is absent.

## Verify first

- Check `hc send --help` and `hc interrupt --help` for exact flags, exit codes, and JSON responses (including what happens when a terminal is `blocked` or already exited).
- Check `packages/cell/src/runtime/station-operator.ts` and `packages/cell/src/runtime/loop.ts` to verify where retry feedback is passed and when a live `RunHandle` can safely be reused (same station, same operator/model, not escalated to a stronger model or Mechanic).
- Check `packages/runners/src/routing.ts` to ensure optional `send?` and `interrupt?` methods forward to the owning runner.

## Requirements

- Runner contract (`packages/runners/src/runner.port.ts`):
  - Add optional `send?(handle: RunHandle, text: string): Promise<boolean>` (returns `false` when delivery fails or terminal is gone/blocked so caller falls back cleanly to a cold retry).
  - Add optional `interrupt?(handle: RunHandle): Promise<boolean>`.
- `herdr-core` adapter (`packages/runners/src/herdr-core.ts`):
  - Implement `send(handle, text)` using `hc send <id> <text>` (refuse/return `false` if terminal is exited or `blocked`; never pass `--force`).
  - Implement `interrupt(handle)` using `hc interrupt <id>`.
  - Redact secrets from logged retry feedback metadata (do not echo raw secrets into timeline).
- Routing (`packages/runners/src/routing.ts`):
  - Forward optional `send?` and `interrupt?` to the owning runner (returning `false` if not supported).
- Cell runtime (`packages/cell/src/runtime/`):
  - Reuse the live handle via `runner.send` only when: the terminal is still alive, the retry targets the same station and operator/model, and warm retries are enabled (cap warm retries per station, e.g. `1..2`, before falling back to a fresh cold restart).
  - If `runner.send` is undefined or returns `false`, fall back seamlessly to existing cold retry (`abort` + `start`).
  - Always tear down the live terminal before moving to a different station, escalating to Mechanic, or delivering.
- Tests:
  - Unit tests in `packages/runners/src/__tests__/herdr-core-runner.test.ts` covering `send` success, `send` returning `false` on exited/blocked terminal, and `interrupt`.
  - Routing test verifying `send?` forwards to the owning runner and returns `false` for runners without it.
  - Cell retry test verifying warm retry reuses the live handle and falls back to cold `start` when `send` returns `false`.

## Out of scope

- Warm retries for legacy `"old"` (`herdr.ts`) or `headless` runners.
- Reusing a terminal across different orders or different stations.
- Changing retry caps or Mechanic escalation rules.

## Done when

- Retrying the same station on `"core"` sends feedback into the live `hc` terminal via `send` instead of cold-starting a new CLI process.
- Failed `send`, blocked/exited terminals, and runners without `send?` fall back automatically to cold retry.
- Legacy `"old"` and `headless` runners remain unchanged.
- `bun run check-types`, `bun run lint`, `bun run format:check`, and `bun run test` pass for touched packages.
