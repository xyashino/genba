---
scope: repo
summary: Stop test daemons and remove the temp root on SIGINT and SIGTERM
why: A signal skips Vitest's global teardown, so each killed run left a daemon, Cell and about 100 MB genba-run folder behind
---

- Vitest global setup handles SIGINT and SIGTERM: stops the run's descendant processes and any process whose command line names the run root, removes the root, then re-raises the signal so the run still fails
- Global teardown uses the same cleanup on normal end
- Regression test starts a fixture run, signals it, and checks its root and worker are gone
