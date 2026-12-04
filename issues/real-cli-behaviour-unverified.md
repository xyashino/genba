---
kind: verify
priority: medium
evidence: untested
status: open
---

# Unverified CLIs left to test

## Problem

- Not installed: `codex`, `opencode`, `copilot`, `glab`
- Installed, not logged in: `cursor-agent` 2026.11.22; its JSON output and live run are unverified
- Claude read mode: heredoc guidance and `genba operator done` are unverified
- Interactive launch of every runner is unverified; argv is checked against `--help` only

## Next

- Install each missing CLI, run `bun run verify:cli --live`, mark supported only after pass
- Log in `cursor-agent` (`agent login` or `CURSOR_API_KEY`), then re-run the live check
