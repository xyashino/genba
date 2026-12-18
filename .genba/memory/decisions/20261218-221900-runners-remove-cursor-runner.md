---
scope: runners
summary: Remove cursor CLI runner adapter and keep five supported runners
why: Supported runner set is now claude, codex, copilot, antigravity, and opencode
date: 2026-12-18
tags: [runners, catalog]
---

- Deleted `packages/runners/src/cursor.ts` and removed `cursorRunner` from `packages/runners/src/catalog.ts`
- Updated `apps/genba/src/cli/commands/init.ts` `RUNNER_PREFERENCE` to `claude`, `codex`, `copilot`
- Updated runner unit tests, `README.md`, `docs/README.md`, `setup-genba` skill, and `lines-and-roles.md` to reflect the five supported runners
  - Kept `.cursor/` IDE sync paths and `.cursorrules` guard entries untouched
