---
scope: genba
summary: Isolate agent env and move daemon token out of repo
why: Agents inherited forge and cloud tokens and could read the daemon CLI token inside their worktree
date: 2026-12-04
sources:
  - issues/agents-can-reach-daemon-token.md
  - docs/boundaries.md
tags: [security, cell, factory]
---

- Child env is an allowlist now, not a blocklist: base vars, runner auth vars, `envAllowlist`, then run vars
  - Base: `PATH`, `HOME`, locale, temp, XDG config, proxy and CA vars; `XDG_RUNTIME_DIR` and `SSH_AUTH_SOCK` dropped
- Never passed: `GH_TOKEN`, `GITHUB_TOKEN`, `GITLAB_TOKEN`, `AWS_*`, every `GENBA_*` except run vars
- Herdr pane launcher starts the agent with `env -i` and the same allowlist
- Agents, checks and changeover hooks get `envAllowlist` from `.genba/config.json`; names only, `GENBA_*` rejected
- Per-runner auth lists: `claude`, `codex`, `cursor`, `antigravity`, `opencode`, `copilot`; a CLI whose token name is not listed needs `envAllowlist`
- Daemon `cli-token` moved to `$XDG_RUNTIME_DIR/genba/<repo hash>/`, else `~/.local/state/genba/<repo hash>/`; folder 0700, file 0600
- Same OS user still reads `$HOME`, `~/.config` credentials and the network; container or OS user is the next phase
- Agents lose env forge tokens and `SSH_AUTH_SOCK`, so they cannot push with them; the Cell delivers
- Removed issue `agents-inherit-full-environment`; `agents-can-reach-daemon-token` retitled and still open
