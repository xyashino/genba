---
scope: runners
summary: Capture herdr pane screen after stopping process group
why: Interactive CLIs print resume lines on SIGTERM shutdown so pre-stop reads miss them
date: 2026-12-20
sources:
  - packages/runners/src/herdr.ts
  - packages/runners/src/__tests__/herdr-runner.test.ts
---

- Stop the process group before calling `saveScreen(run, wasAlive)` in `abort()` so shutdown output is visible in `run.logPath`.
- Guard `saveScreen()` with `screen.stdout.trim().length > 0` so empty, failing, or throwing post-stop reads never overwrite a prior non-empty log.
- Track `run.finishing` across `stopGroup()` and `saveScreen()` so concurrent `wait()` awaits the post-stop capture instead of locking a pre-stop snapshot.
- Skip redundant screen refreshes when `abort()` runs after the group has already exited and `wait()` already captured the screen.
