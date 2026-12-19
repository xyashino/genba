---
scope: runners
summary: Wait for child process exit in exec timeout test
why: CI failed intermittently because childPid was still exiting right after leader exit
date: 2026-12-19
tags: [testing, runners]
---

- Poll `isAlive(childPid)` with `vi.waitFor` in `packages/runners/src/__tests__/exec.test.ts`
- Matches existing async teardown assertion style in `headless-runner.test.ts`
- Leaves `orders/` untracked files untouched
