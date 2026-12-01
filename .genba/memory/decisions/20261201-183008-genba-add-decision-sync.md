---
scope: genba
summary: Track every decision in memory and stop citing replaced ones
why: Dream listed only the 20 newest decisions, kept no record of handled ones and ignored supersedes
date: 2026-12-01
tags: [memory, dream, decisions]
---

- `.genba/memory/decisions.md` records each decision as `cited`, `skipped - reason` or `superseded - newer`
- Replaced means a newer entry sets `supersedes` or the ledger records it; knowledge and notes may not cite it
- Ledger check refuses bad lines, unknown or repeated names and unbacked `cited` records
- Dream brief lists every unrecorded decision instead of the 20 newest; `--now` runs on decisions alone
- `genba doctor` warns about unrecorded decisions
- Seeded the ledger with decisions pages already cite; the rest wait for `genba dream --now`
- Decision-log rule: `supersedes` is required for a full replacement; not enforced by code
- Undeclared contradictions and partial replacements stay with `kaizen` and PR review
