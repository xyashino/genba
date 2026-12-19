---
scope: runners
summary: Save herdr pane screen on exit to record session IDs
why: Interactive runs only saved pane text on abort, losing resume hints on normal exits
date: 2026-12-19
sources:
  - packages/runners/src/herdr.ts
  - packages/runners/src/__tests__/herdr-runner.test.ts
---

- Deduplicate `saveScreen(run)` with an in-flight `screenSave` promise on `PaneRun` so `abort()` and `wait()` never double-read or overwrite `run.logPath`.
- Wrap `saveScreen(run)` in `try/catch` so a missing pane, failed `herdr pane read`, or I/O error never rejects `wait()` or alters `exitCode`.
- Await `saveScreen(run)` in `wait()` before returning on both recorded exit codes and `gone`/`aborted` paths.
- Keep `antigravity.ts` and `claude.ts` parsers unchanged; `herdr pane read --format text` matches their existing resume regexes.
