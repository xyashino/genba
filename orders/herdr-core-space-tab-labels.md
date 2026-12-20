---
title: Add herdr.space and herdr.tab labels for herdr-app auto-adoption
line: fast
type: feat
priority: high
---

## Objective

Pass `herdr.space=<id>` and `herdr.tab=<id>` labels when `packages/runners/src/herdr-core.ts` spawns `hc` terminals so `herdr-app` automatically creates and groups spaces/tabs — both locally and on remote VPS machines (`genba_1`) — with zero `herdr-app` CLI calls or watchers.

## Context

- Per `~/.config/herdr-app/AGENTS.md`, `herdr-app` automatically adopts any `hc` terminal carrying `herdr.space=<id>` and `herdr.tab=<id>` labels:
  - `hc run --keep --label herdr.space=<id> --label herdr.tab=<id> -- ...`
  - Unknown IDs automatically become a new space or tab in `herdr-app`.
  - Labels are local to the machine where `hc` runs, so VPS runs appear automatically in any connected `herdr-app` without needing `herdr-app` installed on the VPS.
- `packages/runners/src/herdr-core.ts` already passes `genba=true`, `genba_tab`, and `genba_workspace` labels on `hc run --bg`.
- Terminals without `herdr.space` / `herdr.tab` stay out of `herdr-app` spaces.

## Verify first

- Check exact `hc run` label building in `packages/runners/src/herdr-core.ts` (including `sanitizeLabel`).
- Confirm `herdr.space` and `herdr.tab` values are safe with `sanitizeLabel` (dots, colons, dashes).
- Check `packages/runners/src/__tests__/herdr-core-runner.test.ts` for existing assertions on `hc run` args/labels.

## Requirements

- In `packages/runners/src/herdr-core.ts`:
  - Pass `--label herdr.space=<sanitized-workspace>` and `--label herdr.tab=<sanitized-tab>` (derived from `spec.pane.workspace` and `spec.pane.tab`) alongside `genba=true`, `genba_tab`, and `genba_workspace`.
  - Keep `herdr.space` stable per repo/cell workspace so stations of the same Cell/Order group into one space, and `herdr.tab` unique per station tab.
  - Keep existing `closeFinished()` (`hc rm`) and `abort()` (`hc kill`) behavior so finished terminals still close their pane cleanly.
  - Do not call `herdr-app` CLI from `packages/runners/src/herdr-core.ts`.
- Update `packages/runners/src/__tests__/herdr-core-runner.test.ts` to assert `herdr.space=` and `herdr.tab=` labels are passed on `hc run`.

## Out of scope

- Building a `herdr-app` UI mod (`~/.config/herdr-app/mods/`).
- Changing legacy `"herdr": "old"` (`packages/runners/src/herdr.ts`) or `headless` runners.

## Done when

- Running an order with `"herdr": "core"` locally OR on a VPS automatically creates/groups spaces and tabs inside `herdr-app`.
- Finished terminals still clean up via `hc rm`.
- `bun run check-types`, `bun run lint`, `bun run format:check`, and `bun run test` pass for `@repo/runners`.
