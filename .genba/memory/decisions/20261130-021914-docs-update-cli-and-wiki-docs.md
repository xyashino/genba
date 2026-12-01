---
scope: docs
summary: Sync README and docs with dream, wiki and kaizen
why: Docs still lacked genba dream, the wiki config keys, allowPaths and kaizen, so they no longer matched the CLI and runtime
date: 2026-11-30
---

- `README.md`: documents `genba dream [--now] [--dry-run] [--json]`
- `docs/README.md`: lists `kaizen` among built-in roles and adds the `.genba/wiki/` knowledge note
- `docs/lines-and-roles.md`: documents `wiki` and `dream.everyMerged` in `config.json`
- `docs/lines-and-roles.md`: documents `allowPaths` and live broken wiki link checks in `ROLE.md` guards
- `docs/lines-and-roles.md`: documents the built-in `kaizen` role and `.genba-local/runs/<orderId>/summary.md`
- `docs/lines-and-roles.md`: adds a `genba dream` section (merged-only gate, closed and consolidated cleanup)
