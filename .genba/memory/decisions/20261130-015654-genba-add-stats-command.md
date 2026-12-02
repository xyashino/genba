---
scope: genba
date: 2026-11-30
summary: Add genba stats for first-pass, autonomous and merge rates
why: Local queue showed no measure of clean deliveries or merged PRs, so the factory's yield was invisible
---

- Add `genba stats [--json]`: prints order counts and OEE rates from the daemon's SQLite
- Add `GET /api/v1/factory/stats` in Factory: pure `computeStats` over orders, steps and incidents
- First-Pass Yield: share of delivered, merged or closed orders whose executed non-side steps each ran once, with zero incidents
- Autonomous Rate: share of delivered, merged or closed orders with no incident triaged to supervisor; mechanic recovery counts as autonomous
- Merge Rate: merged / (merged + closed)
- A rate with a zero denominator is `null` in JSON and `n/a` in the table, never `NaN` or `0%`
- Token usage and cost stay out: deferred per docs/migration.md
- Phase 4 marked Done in docs/migration.md
