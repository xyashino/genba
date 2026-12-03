---
scope: genba/cell
summary: Restrict codex read mode; keep antigravity and opencode off
why: codex loopback needs workspace-write; agy plan stops shell and opencode plan refuses output writes
date: 2026-12-03
---

- codex read mode: `--ask-for-approval never exec --sandbox workspace-write -c sandbox_workspace_write.network_access=true`
  - Result: `read-only` blocks loopback (000) and file writes; `workspace-write` + `network_access` gives loopback 200 and writes succeed
  - No tried setting allows loopback and blocks repo writes (`read-only` + `network_access`, `sandbox_permissions` variants)
  - Repo edits stay open; `guardViolations` + `restoreWorktree` is the net; `.git/` blind spot still open
  - Probed with `codex` 0.173.0 in scratch (npm), not global; `codex exec` not run live (no login)
- antigravity: `restrictsReadMode` stays `false`; read argv equals write argv
  - Result: `--mode plan` (with or without `--sandbox`) auto-denies shell, so no loopback and no file writes
  - `--mode auto --sandbox` and `accept-edits --sandbox`: loopback 200, file write and edit succeed; `--sandbox` blocked nothing observed
  - Probed with `agy` 1.5.23 (installed locally)
- opencode: `--agent plan` argv kept for read; `restrictsReadMode` stays `false`
  - Result: `plan` denies `edit` except `.opencode/plans/*.md`, bash allowed, loopback 200; heredoc write of `audit.md` refused ("Blocked by plan mode")
  - Control `--agent build` with the same prompt wrote `audit.md`, so the refusal is the plan agent
  - Probed with `opencode-ai` 1.19.6 in scratch (npm), not global; models `big-pickle`, `nemotron-3.5-super-vl-free`
- Tests: exact read and write argv for codex, opencode, antigravity; `restrictsReadMode` for all six runners; exact-argv tests pin commands, they do not prove a read restriction
- Closed `codex-read-only-blocks-operator` and `antigravity-opencode-ignore-read-mode` issues; guarantee issue kept open, with opencode and agy limits
