---
scope: genba
summary: Gate claims on runner quota and per-order cost cap
why: Cells sent no quotas and no cost cap existed; min usage pct was config-only with no source
date: 2026-12-04
---

- Cell: optional `probeQuota()` on runner adapters, catalog and port; null = unknown, never 0
- Cell loop: probe installed runners, cache per runner 60s (`QUOTA_TTL_MS`), null cached too, send `quotas` on `POST /cells/claims`
- Probe verified: `agy usage --json` exit 0, `groups[].buckets[].remaining_fraction`; tightest bucket = remainingPct (floor), its `reset_time` = resetsAt
  - Model groups share one runner: min across Gemini and Claude/GPT buckets, conservative
- No verified non-interactive quota source, no probe: `claude` (`--help`, `auth status` show none), `cursor-agent` (`status`, `about` show none)
- Not installed here, unverified, no probe: `codex`, `opencode`, `copilot`
- Factory claim walks ranked candidates; agent stations only (operator, mechanic)
  - cost gate first: `defaults.maxOrderCostUsd` set and known `costUsd` sum >= cap: open `budget_exceeded` incident (triage supervisor), queue escalate, no agent job
  - quota gate second: runner below `minRemainingUsagePct` skips candidate; `blockedReason: insufficient_usage` only when all blocked
- `maxOrderCostUsd`: optional positive in `defaults`; null cost never counts as 0
- `checkRunnerQuota` moved `cell/domain/quota.ts` to `@repo/line/quota`: factory cannot import cell
- Factory reads `.genba/config.json` per claim (`FactoryContext.manifest`), so edits apply without restart
- Issues: removed `quota-gate-has-no-source`, `usage-storage-and-cost-deferred`; added `runner-quota-unprobed`
