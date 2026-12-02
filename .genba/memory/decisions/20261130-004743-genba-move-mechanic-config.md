---
scope: genba
summary: Move default mechanic agent config to .genba/config.json
why: Every line repeated the same mechanic block; one repo default lets lines inherit it and override when needed
date: 2026-11-30
---

- `.genba/config.json` takes `mechanic`; it defaults to `profile: mechanic`, `runner: claude`, `model: sonnet`, `timeout: 20m`, `permission: read` when omitted
- Line `mechanic` is optional and overrides the repo default for that line
- Mechanic station runs `job.line.mechanic ?? job.manifest.mechanic`
- `genba init` writes `mechanic` into the config and drops `model` when the runner is not `claude`
- Built-in and repo line files no longer repeat the mechanic block
- `genba doctor` checks the repo mechanic (role, runner, read-mode support) with the line agents
- Cell Vitest transforms `.md` text imports like `apps/genba`, so the mechanic test drives `runMechanicStation` through a real git repo and the runner port
