---
title: Sync README and docs with orders import, wiki, and genba dream
line: fast
priority: low
---

## Objective

Update `README.md`, `docs/README.md`, and `docs/lines-and-roles.md` so they match the current CLI commands (`genba orders import`, `genba dream`) and `.genba/wiki/` + `kaizen` + `allowPaths` behaviour.

## Context

- `README.md` line 22 still lists `genba import <dir>`, while `apps/genba/src/cli/main.ts` uses `genba orders import [<path>...]` and now includes `genba dream [--now] [--dry-run] [--json]`.
- `docs/README.md` lists built-in roles (`planner`, `builder`, `doctor`, `mechanic`) without `kaizen`.
- `docs/lines-and-roles.md` documents `.genba/config.json`, `ROLE.md` guards (`requireDiff`, `forbidPaths`), built-in roles, and `.genba-local/runs/`, but does not yet document `wiki` / `dream.everyMerged` in `config.json`, `allowPaths` + live wiki link checks, built-in `kaizen` role, `summary.md` in `.genba-local/runs/<orderId>/`, or `genba dream` cleanup.

## Out of scope

- Changing code, tests, or `.nitpick/` rules.
- Updating `docs/migration.md` phase status (Phase 4 is not implemented yet).

## Done when

- [ ] `README.md` replaces `genba import <dir>` with `genba orders import [<path>...]` and mentions `genba dream`
- [ ] `docs/README.md` includes `kaizen` among built-in roles and notes `.genba/wiki/` + `genba dream`
- [ ] `docs/lines-and-roles.md` documents `wiki` and `dream.everyMerged` in `.genba/config.json`, `allowPaths` and live broken-wiki-link validation in `ROLE.md` guards, built-in `kaizen` role, `.genba-local/runs/<orderId>/summary.md`, and `genba dream` (merged-only gate + closed/consolidated cleanup)
- [ ] One ADR entry added in `decisions/`
- [ ] `bun run ci:verify` passes
- [ ] `bun run nitpick:check` passes
