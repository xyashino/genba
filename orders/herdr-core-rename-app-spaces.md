---
title: Best-effort rename herdr-app spaces and tabs from herdr-core runner
line: fast
type: feat
priority: medium
---

## Objective

When `herdr-app` is installed and running, call `herdr-app do space.rename` and `herdr-app do tab.rename` best-effort after `createHerdrCoreRunner` launches a space/tab so `herdr-app` displays the actual `workspace` and `tab` names (e.g. `genba:genba-a55cab:cell-1`, `logs`, `build:my-order`) instead of unnamed folder/number defaults, while silently skipping when `herdr-app` is absent (such as headless VPS runs).

## Context

- `herdr-app` auto-adopts `hc` terminals carrying `herdr.space=<id>` and `herdr.tab=<id>` labels, but creates unknown spaces and tabs **unnamed**:
  - Unnamed spaces display the folder basename (e.g. `genba`).
  - Unnamed tabs display their tab index (`1`, `2`, ...).
- Verified `herdr-app` commands (from `herdr-app commands`):
  - `herdr-app do space.rename --id <id> --name <name>`
  - `herdr-app do tab.rename --id <id> --name <name>`
- `packages/runners/src/herdr-core.ts` launches station terminals with `herdr.space=<workspace>` and `herdr.tab=<tab>`, and launches the `logs` terminal with `herdr.space=<workspace>` and `herdr.tab=logs`.
- On headless VPS hosts, `herdr-app` is not installed; `hc` remains the sole runtime.

## Requirements

- Add a tiny best-effort helper in `packages/runners/src/herdr-core.ts` (using `deps.process.run`):
  - `renameSpace(workspace)` calls `herdr-app do space.rename --id <workspace> --name <workspace>` once per workspace (best-effort, memoized in the runner instance).
  - `renameTab(tab)` calls `herdr-app do tab.rename --id <tab> --name <tab>` (best-effort).
  - Swallow any error or non-zero exit code silently so headless/VPS runs and closed `herdr-app` windows never log warnings, fail `start()`, or affect delivery.
- Invoke best-effort renaming:
  - For the `logs` tab right after ensuring/spawning the `logs` terminal (`renameSpace(workspace)` and `renameTab('logs')`).
  - For each station terminal right after launching via `hc run --bg` (`renameSpace(workspace)` and `renameTab(tab)`).
- Keep `hc` as the sole execution runtime; never depend on `herdr-app` to start, wait on, read, or kill terminals.
- Update `packages/runners/src/__tests__/herdr-core-runner.test.ts` to cover:
  - Calls `herdr-app do space.rename` and `herdr-app do tab.rename` with `--id` and `--name` for station and `logs` terminals.
  - Deduplicates `space.rename` per workspace within a runner instance.
  - Missing/failing `herdr-app` does not fail `start()` or `logs` creation.
- Add one ADR entry under `.genba/memory/decisions/` following `.agents/rules/decision-log.md`.

## Out of scope

- Blocking or failing runs when `herdr-app` is not installed or running.
- Auto-launching `herdr-app`.
- Changing legacy `packages/runners/src/herdr.ts` or `headless.ts`.

## Done when

- When `herdr-app` is running, spaces and tabs created by `createHerdrCoreRunner` show their real `workspace`, `logs`, and `<station>:<order>` names.
- When `herdr-app` is absent or closed, `createHerdrCoreRunner` succeeds identically with zero errors.
- `bun run check-types`, `bun run lint`, `bun run format:check`, `bun run test`, and `bun run nitpick:check` pass for touched packages.
