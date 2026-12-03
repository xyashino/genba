---
scope: genba
summary: Add PR agent run details and drop OEE stats
why: PR reviewers need per-step agent session, cost and usage details while OEE stats were unused
date: 2026-12-03
---

- Remove OEE stats (`genba stats`, `GET /factory/stats`, `factoryStatsContract`, domain calculator)
- Extend runner output parsers (`claude`, `antigravity`, `codex`, `cursor`, `opencode`, `copilot`)
  - Extract session id, optional url, optional resume command, token usage and cost
- Persist `session`, `cost_usd` and `usage` on `jobs` (migration `0004_job_metrics`) and pass order jobs in job assignments
- Render collapsed `Agent runs` section (`{{agent_runs}}`) in delivered PR bodies with per-step agent, session, cost and usage
