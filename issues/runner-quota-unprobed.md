---
kind: verify
priority: medium
evidence: confirmed
status: open
---

# Runner quota probes cover one CLI

## Problem

- Only `antigravity` probes quota: `agy usage --json` (exit 0, buckets with `remaining_fraction`, `reset_time`)
- No non-interactive quota source found, this host:
  - `claude`: `--help` and `auth status` show no usage; `auth status` has plan tier only
  - `cursor-agent`: `status` and `about` show auth and version only
- Not installed here, unverified: `codex`, `opencode`, `copilot`
- Unprobed runners report unknown quota: gate allows them, never 0%

## Next

- On a host with each CLI, find its usage command or endpoint; add `probeQuota` to that adapter
