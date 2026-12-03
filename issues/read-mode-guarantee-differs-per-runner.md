---
kind: decision
priority: medium
evidence: confirmed
status: open
---

# Same `read` permission, different guarantees

## Problem

- `restrictsReadMode` is only yes / no
- `claude`: edit tools denied, shell can write
- `codex`: `workspace-write` + loopback; repo edits not blocked by the runner, only by `guardViolations` + `restoreWorktree` (sandbox probe, no live login)
- `opencode`: `--agent plan` denies edit tool by config, bash allowed, loopback 200 live; model refuses shell writes in plan mode (live), so `restrictsReadMode: false`
- `antigravity`: no read mode; `--mode plan` stops all shell, so `genba operator` cannot run (live)
- `cursor` plan mode and `copilot` `--deny-tool write` untested, including operator access

## Next

- Report `canCallOperator` and protection level per adapter, from real runs
- Live-run `codex exec` once logged in (`codex login`); not verified here
- Re-probe `opencode --agent plan` heredoc writes after an opencode upgrade; flip `restrictsReadMode` only if the write succeeds
