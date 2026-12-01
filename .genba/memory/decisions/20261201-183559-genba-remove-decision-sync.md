---
scope: genba
summary: Remove decision sync so memory works without a decisions folder
why: Genba runs in external repos that need no decisions folder, so memory must not be built on one
date: 2026-12-01
tags: [memory, dream]
---

- Removed the decision ledger, replaced-decision checks, the doctor warning and the kaizen decision rules
- `genba dream` no longer reads `decisions/`, including the earlier list of recent entries
- `--now` needs at least one ready run again
- Memory learns from run summaries; any repo file can be a source
- Kept the end-to-end dream test, which runs in a repo without `decisions/`
- Delivery `requireAdr` stays an optional line setting and is unchanged
- Replaces the earlier decision-sync entry from this branch
