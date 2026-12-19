---
scope: runners/herdr
summary: Clear screen and scrollback when starting herdr tabs
why: Initial shell prompt and launcher echo clutter new herdr tabs and captured screen logs
date: 2026-12-19
tags: [runners, herdr, cli]
---

- Export `CLEAR_SCREEN` (`\x1b[2J\x1b[3J\x1b[H`) from `packages/runners/src/pane-exec.ts`
  - Write it in `runPaneSpec` before spawning the child only when stdout is a TTY
  - Accept injectable `isTTY` and `write` options for testing
- Add opt-in `--clear` flag to `genba watch --full` in `apps/genba/src/cli/main.ts` and `watch-full.ts`
  - Write `\x1b[2J\x1b[3J\x1b[H` before the header only when both `--clear` and `isTtyOf(deps)` are true
  - Reject `genba watch --clear` without `--full`
- Include `--clear` in `logsCommandOf` in `packages/line/src/cells.ts` so new herdr `logs` tabs start clean
