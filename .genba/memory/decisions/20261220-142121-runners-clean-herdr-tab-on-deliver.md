---
scope: runners
summary: Close lingering finished herdr tab when deliver passes
why: Last agent tab stayed open after deliver because closeTab only ran on next start
date: 2026-12-20
sources:
  - packages/runners/src/runner.port.ts
  - packages/runners/src/herdr.ts
  - packages/runners/src/routing.ts
  - packages/cell/src/runtime/loop.ts
tags: [herdr, deliver, cleanup]
---

- Add optional `closeFinished?(): Promise<void>` to `RunnerPort`
- Implement `closeFinished` in `createHerdrRunner` to close `finished` best-effort and reset it
- Forward `closeFinished` through `createRoutingRunner` to headless and pane runners
- Call `deps.runner.closeFinished?.()` in `runJob` after `archiveOrNote` when `DELIVER_STATION` passes
  - Log `tab close failed` warning in timeline if `closeFinished` rejects
  - Keep tab open for non-final transitions, failures, and escalations
