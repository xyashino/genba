---
title: Capture herdr pane screen after stopGroup
summary: abort() stops the process group before reading the screen so SIGTERM resume lines are saved
paths:
  - packages/runners/src/herdr.ts
  - packages/runners/src/__tests__/herdr-runner.test.ts
sources:
  - packages/runners/src/herdr.ts
  - packages/runners/src/__tests__/herdr-runner.test.ts
  - .genba/memory/decisions/20261220-141405-runners-save-herdr-screen-after-stop.md
verifiedAt: 1b469b0
---

# Capture herdr pane screen after stopGroup

Interactive CLIs (`claude`, `agy`) print resume/conversation lines on SIGTERM shutdown. In `createHerdrRunner`:

- `abort()` stops the process group before calling `saveScreen(run, wasAlive)`, keeping the tab open until next `start()`.
- `saveScreen()` writes `run.logPath` only when `exitCode === 0` and `screen.stdout.trim().length > 0`, so failing, throwing, or empty post-stop reads never overwrite a prior non-empty log.
- `run.finishing` wraps `stopGroup()` + `saveScreen()` so concurrent `wait()` awaits the post-stop capture instead of locking a pre-stop snapshot.
