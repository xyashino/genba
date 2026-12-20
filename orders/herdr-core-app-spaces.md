---
title: Create herdr-app spaces and tabs for herdr-core runs when the app is open
line: feature
type: feat
priority: medium
---

## Objective

When running with `"herdr": "core"`, mirror Cell/Order terminals into `herdr-app` spaces and tabs (using `herdr-app do space.new` / `tab.new --focus false`) whenever a `herdr-app` window is running, while silently skipping UI commands when only `hc` CLI is available (such as headless VPS runs).

## Context

- `packages/runners/src/herdr-core.ts` launches persistent `hc` terminals via `hc run --bg` with labels (`genba=true`, `genba_tab`, `genba_workspace`).
- `herdr-core` (`hc`) does not manage GUI windows, spaces, or tabs; `herdr-app` only displays terminals inside spaces/tabs created via `herdr-app`.
- `herdr-app ls` inspects live spaces, tabs, and pane/terminal IDs; `herdr-app status` checks whether the window is running.
- `herdr-app do space.new --name <name> --folder <path> --focus false` creates a space without stealing focus (and accepts `--machine <name>` for remote spaces).
- `herdr-app do tab.new --name <name> --focus false` opens a tab in the space.

## Verify first

- Check exact `herdr-app commands` output for `space.new`, `tab.new`, `space.close`, `tab.close`, and whether `tab.new` / `pane` can attach an existing `hc` terminal ID (`t5`) directly instead of spawning a second process.
- Confirm `herdr-app ls` exit code and stderr when no `herdr-app` window is running (so skipping is fast and silent).
- Verify whether `space.new` / `tab.new` accept `--space <id>` or require focusing first, and avoid stealing user focus.

## Requirements

- Keep `hc` (`herdr-core`) as the sole execution runtime in `packages/runners/src/herdr-core.ts` (never depend on `herdr-app` to start, wait on, read, or kill an agent).
- Add a tiny best-effort `herdr-app` UI helper (optional, injected or probed at runtime):
  - Check if `herdr-app` is installed and running (`herdr-app status` or `herdr-app ls` returning exit 0); if not, no-op silently.
  - Ensure a space exists for the repo/order (`--name <project>` or `<order-slug>`, `--folder <cwd>`, `--focus false`).
  - Show the station's `hc` terminal in a tab named `<station>:<order-slug>` (`--focus false`) using the supported attach/open command verified above.
  - Clean up (close) the tab on `closeFinished()` best-effort; never fail delivery if `herdr-app` is closed or errors.
- Add unit tests covering:
  - `herdr-app` unavailable/closed -> silent no-op, `hc` run still succeeds.
  - `herdr-app` open -> ensures space and opens/attaches tab with `--focus false`.
  - Failing `herdr-app` close command does not fail `closeFinished()`.

## Out of scope

- Replacing `hc` with `herdr-app` as the runtime.
- Changing legacy `"herdr": "old"` (`packages/runners/src/herdr.ts`) or `headless` runners.
- Auto-launching the `herdr-app` window if it is closed.

## Done when

- When `herdr-app` is open, `"herdr": "core"` runs appear automatically in a named space/tab without stealing focus.
- When `herdr-app` is closed or on a headless VPS, `"herdr": "core"` runs work identically via `hc` with zero errors or warnings.
- `bun run check-types`, `bun run lint`, `bun run format:check`, and `bun run test` pass for touched packages.
