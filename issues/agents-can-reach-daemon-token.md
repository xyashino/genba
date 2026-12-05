---
kind: decision
priority: high
evidence: confirmed
status: open
---

# Agents share the OS user

## Problem

- Agent runs as your user, so it can read `$HOME`, ambient `git`/`gh` credentials in `~/.config`, and the network
- Daemon token moved out of the repo to a user-private state folder, and agent env is allowlisted, but a same-user agent can still find that folder

## Next

- Separate OS user or container per Cell (future phase, out of scope for the isolation order)
- Until then: trusted repos and orders only
