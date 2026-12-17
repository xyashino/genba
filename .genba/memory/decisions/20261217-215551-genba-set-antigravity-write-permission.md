---
scope: genba
summary: Set antigravity roles to write permission and enable memory autoUpdate
why: Antigravity has no read-only mode supporting genba operator calls on this host
tags: [config, antigravity]
---

- Set `mechanic`, `operators.planner`, and `operators.doctor` permission to `write` in `.genba/config.json`
- Enable `memory.autoUpdate` in `.genba/config.json`
