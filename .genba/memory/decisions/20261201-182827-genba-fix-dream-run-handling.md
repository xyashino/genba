---
scope: genba
summary: Keep run evidence until memory merges and learn from failures
why: Dream deleted runs when its PR only opened, skipped escalations, counted its own run and saw no retry reasons
date: 2026-12-01
tags: [dream, memory]
---

- Escalated runs are ready for consolidation; delivered runs still need a merged PR
- `dream` line runs are never consolidated
- A run is marked only when its `sessions/<orderId>.md` is on the dream branch, so a missing summary is retried
- Marked folders are deleted only after the memory PR merges and `dream.keepRunsDays` (default 30) pass
- A closed memory PR makes its runs ready again; a newer run summary voids the mark
- Each failed, blocked, environment-error and Mechanic result goes to `failures.log` and into summary notes
- Failure text is redacted and cut to 500 characters
- Report fields: `ready`, `consolidating`, `expired`, `consolidatedRuns` replace `merged` and `cleanedConsolidated`
- Not covered: human review comments on the forge PR are not collected
