---
title: Clear screen and scrollback when starting new herdr tabs
line: standard
priority: medium
---

## Objective

Clear the viewport, scrollback buffer, and cursor position (`\x1b[2J\x1b[3J\x1b[H`) whenever Genba starts a command in a new `herdr` tab so the initial shell prompt and launcher command echo do not clutter the tab or captured screen logs.

## Context

- Parent order `os-agnostic-herdr-runner` adds a Bun-native `runPaneSpec` executor in `packages/runners/src/` invoked via `genba __exec <specPath>` for every agent station tab opened by `packages/runners/src/herdr.ts`.
- `packages/host/src/herdr-workspaces.ts` (`showLogs`) starts the workspace's `logs` tab using `logsCommandOf` from `packages/line/src/cells.ts`, which invokes `genba watch --full --cell <cellId>`.
- `apps/genba/src/cli/commands/watch-full.ts` (`runWatchFull`) renders the live Cell timeline and uses `isTtyOf(deps)` from `apps/genba/src/cli/context.ts`.

## Requirements

- Define the ANSI clear sequence `\x1b[2J\x1b[3J\x1b[H` (clear screen, clear scrollback, move cursor home) as a constant — do not shell out to `printf` or `clear`.
- In the `packages/runners` pane executor (`runPaneSpec`), write `\x1b[2J\x1b[3J\x1b[H` to stdout immediately before spawning the agent child process only when stdout is a TTY (`process.stdout.isTTY` or an injectable `isTTY` / `write` option for testing).
- Add a `--clear` boolean flag to `genba watch --full` in `apps/genba/src/cli/main.ts` and `apps/genba/src/cli/commands/watch-full.ts`:
  - When `--clear` is set and `isTtyOf(deps)` is true, write `\x1b[2J\x1b[3J\x1b[H` before rendering the timeline header.
  - When `--clear` is omitted (manual `genba watch --full` in a user's terminal) or stdout is not a TTY, do not write the clear sequence.
- Update `logsCommandOf` in `packages/line/src/cells.ts` to include `--clear` so new `herdr` `logs` tabs also start clean.
- Add unit tests:
  - In `packages/runners/src/__tests__/herdr-runner.test.ts`: verify `runPaneSpec` writes `\x1b[2J\x1b[3J\x1b[H` before child output when TTY is true, and omits it when TTY is false.
  - In `apps/genba/src/__tests__/` (and `packages/line/src/__tests__/` if `logsCommandOf` is tested there): verify `watch --full --clear` emits the clear sequence only when TTY is true, `watch --full` without `--clear` does not, and `logsCommandOf` includes `--clear`.

## Open decisions

- Clearing the `logs` tab via `watch --full --clear`: default to opt-in `--clear` passed by `logsCommandOf` so manual `genba watch --full` runs do not wipe a user's own terminal scrollback.

## Out of scope

- Changing `herdr` tab creation or `herdr pane read` behavior in `packages/runners/src/herdr.ts`.
- Clearing output in headless (non-`herdr`) runs.

## Done when

- [ ] `runPaneSpec` writes `\x1b[2J\x1b[3J\x1b[H` before spawning the child when stdout is a TTY, and skips it when stdout is not a TTY.
- [ ] `genba watch --full --clear` writes `\x1b[2J\x1b[3J\x1b[H` before the header when TTY is true, and `logsCommandOf` passes `--clear`.
- [ ] No `printf`, `clear`, or POSIX shell command is used to emit the sequence.
- [ ] Unit tests cover TTY vs non-TTY behavior for both `runPaneSpec` and `watch --full --clear`.
- [ ] `bun run ci:verify` passes.
- [ ] `bun run nitpick:check` passes.
