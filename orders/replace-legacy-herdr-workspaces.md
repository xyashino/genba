---
title: Replace legacy herdr-workspaces with hc terminal cleanup
line: standard
type: refactor
priority: high
---

## Objective

Replace legacy `herdr` CLI calls in `packages/host/src/herdr-workspaces.ts` with `herdr-core` (`hc`) terminal cleanup so stopping a Cell or daemon closes and removes its `genba=true` workspace terminals (including the `herdr.tab=logs` terminal).

## Context

- `packages/runners/src/herdr.ts` was removed in PR #163, leaving `packages/host/src/herdr-workspaces.ts` as leftover legacy plumbing.
- `packages/host/src/herdr-workspaces.ts` still invokes `const HERDR = 'herdr'` (`herdr workspace list/create/close`) and writes `herdr-workspaces.json`.
- Still wired in:
  - `packages/factory/src/start.ts` (imports `createHerdrWorkspaces`, uses `createFileLock('herdr.lock')`)
  - `apps/genba/src/standalone/main.ts` (imports `createHerdrWorkspaces`, uses `createFileLock('herdr.lock')`)
  - `packages/factory/src/application/services/cells/cell-homes.ts` (calls `close()` on Cell/daemon shutdown)
- `packages/runners/src/herdr-core.ts` spawns station and `logs` terminals with labels `genba=true`, `genba_workspace=<label>`, and `herdr.tab=<tab>`.
- Currently `cellHomes.close()` calls legacy `herdr` instead of `hc`, so `logs` terminals are never cleaned up on stop.

## Verify first

- Check `WorkspacePort` definition and every caller of `ensure`, `drop`, or `close` across `packages/` and `apps/`.
- Check exact `hc ls --all --json --label genba=true`, `hc kill`, and `hc rm` behavior when cleaning up live and finished terminals for a workspace label.
- Check existing tests in `packages/host/`, `packages/factory/`, and `apps/genba/` referencing `herdr-workspaces`, `createHerdrWorkspaces`, `herdr-workspaces.json`, or `herdr.lock`.

## Requirements

- Replace legacy `herdr` workspace calls with `hc` cleanup:
  - Find terminals matching `genba=true` and `genba_workspace=<label>` via `hc ls --all --json --label genba=true`.
  - Kill live matching terminals (`hc kill <address>`) and remove matching terminals (`hc rm <address>`) best-effort.
  - Never fail Cell or daemon shutdown if `hc` is unavailable, a terminal already exited, or a command returns non-zero.
- Remove `herdr-workspaces.json` bookkeeping and unused `herdr.lock` wiring from `packages/factory/src/start.ts` and `apps/genba/src/standalone/main.ts` (drop `ensure()` if no production caller remains).
- Update `packages/factory/src/application/services/cells/cell-homes.ts` comments and cleanup call to match `hc` behavior.
- Add/update unit tests covering:
  - Cleaning up both live and finished terminals matching `genba_workspace=<label>` without touching other workspaces.
  - Non-fatal handling when `hc` is missing or a kill/rm fails.
- Add one ADR entry under `.genba/memory/decisions/` following `.agents/rules/decision-log.md`.

## Unchanged

- `packages/runners/src/herdr-core.ts` launch, warm-retry, and `logs` tab spawning behavior.
- `headless` (`herdr: false`) shutdown behavior.

## Out of scope

- Changing `herdrModeSchema` in `packages/line/src/manifest.ts` or `genba init` detection (handled in a separate order).

## Done when

- Zero references to `const HERDR = 'herdr'`, `herdr-workspaces.json`, or `herdr.lock` remain in `packages/` or `apps/`.
- Stopping a Cell or daemon cleans up its `hc` workspace terminals (including `herdr.tab=logs`) best-effort.
- `bun run check-types`, `bun run lint`, `bun run format:check`, `bun run test`, and `bun run nitpick:check` pass for touched packages.
