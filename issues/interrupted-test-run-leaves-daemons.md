---
kind: bug
priority: medium
evidence: confirmed
status: open
---

# Interrupted test run leaves daemons

## Problem

- `e2e.test.ts` stops its daemon only in `afterAll`
- Run killed (turbo cancels after another task fails, station timeout): daemon, Cell and temp root stay

## Next

- Daemon exits when its repo disappears, or test kills it from a signal handler
