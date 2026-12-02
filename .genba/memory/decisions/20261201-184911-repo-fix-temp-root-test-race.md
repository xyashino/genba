---
scope: repo
summary: Wait for the killed worker to vanish in the temp root test
why: The test checked the worker right after the run exited and failed on CI with the SIGTERM case
date: 2026-12-01
sources:
  - packages/host/src/__tests__/temp-root.test.ts
---

- `temp-root.test.ts` retries the worker check with `vi.waitFor`; a surviving worker still fails the test
- Likely cause: a killed process answers signal 0 until reaped; not reproduced locally in 40 runs
