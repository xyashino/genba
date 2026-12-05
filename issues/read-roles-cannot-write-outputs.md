---
kind: decision
priority: high
evidence: confirmed
status: open
---

# Read roles must write output files

## Problem

- `planner`, `doctor`, `mechanic` are `mode: read` but require `plan.md`, `audit.md`, `diagnosis.md`
- Claude works around with shell heredoc (untested live)
- Live (2026-12-03): `agy --mode plan` writes nothing and runs no shell; `agy` stays out of read roles
- Live (2026-12-03): `opencode run --agent plan` refused a heredoc write to `audit.md` (models `big-pickle`, `nemotron-3.5-super-vl-free`); same prompt under `--agent build` wrote it; `opencode` stays out of read roles
- Codex read uses `workspace-write` (sandbox probe, no live login); repo edits are caught by `guardViolations` + `restoreWorktree`, not the sandbox

## Next

- Suggested: `genba operator write <output-name>` reading stdin; Cell maps name to path, rejects unknown names
