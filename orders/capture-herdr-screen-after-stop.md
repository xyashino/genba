---
title: Capture herdr pane screen after agent process stops so exit resume lines are saved
line: standard
type: fix
priority: medium
---

## Objective

Read the `herdr` pane screen after the agent process group has stopped in `abort()` (and refresh it instead of locking a pre-exit memoized snapshot) so resume commands printed on shutdown (such as `claude --resume <id>` and `agy --conversation=<id>`) are captured in `run.logPath`.

## Context

- `packages/runners/src/herdr.ts` defines `saveScreen(run)` (lines 147-168), which runs `herdr pane read <paneId> --lines 500 --format text` and writes `screen.stdout` to `run.logPath`.
- `saveScreen(run)` memoizes `run.screenSave ??= ...`, so once called it never reads the pane again.
- In `abort(handle)` (`packages/runners/src/herdr.ts`, lines 234-246), `await saveScreen(run)` runs *before* `await stopGroup(run.pid)`. When an interactive CLI prints its session/resume line on SIGTERM shutdown, the saved log misses it.
- In `wait(handle)` (`packages/runners/src/herdr.ts`, lines 248-260), normal exit calls `await saveScreen(run)` after the exit file is written.
- `packages/runners/src/claude.ts` (`RESUME_RE`) and `packages/runners/src/antigravity.ts` (`CONVERSATION_RE`) rely on those lines in `run.logPath` to populate `report.session`.

## Verify first

- Check `packages/runners/src/__tests__/herdr-runner.test.ts` to confirm how `abort()` and `saveScreen()` are currently tested.
- Check whether `herdr` keeps the pane readable right after `stopGroup(run.pid)` returns (before `closeTab(finished)` runs on the next `start()`).

## Requirements

- In `abort()` (`packages/runners/src/herdr.ts`), capture the screen *after* `stopGroup(run.pid)` completes so exit output is visible.
- Keep a best-effort fallback read (or do not overwrite a non-empty log with an empty read) in case the pane already closed when the process exited.
- Ensure `abort()` does not leave `run.screenSave` frozen at a pre-exit snapshot if the process later prints a resume line on shutdown.
- Keep the pane tab open after `stopGroup` just as today (`finished = run.tabId`, closed on the next `start()`).
- Add/update tests in `packages/runners/src/__tests__/herdr-runner.test.ts` verifying that `abort()` reads the screen after stopping the process group and preserves a prior snapshot if the post-stop read fails or is empty.

## Out of scope

- Changing `claude.ts` / `antigravity.ts` interactive commands to emit JSON.
- Increasing `LOG_LINES` beyond 500 or parsing interactive cost/token usage.

## Done when

- `abort()` calls `herdr pane read` after `stopGroup(run.pid)`.
- A failing or empty post-stop pane read does not clobber a non-empty saved log.
- `bun run check-types`, `bun run lint`, `bun run format:check`, and `bun run test` pass for `packages/runners`.
