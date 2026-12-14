---
title: Rewire packages/cell and apps/genba to @repo/forge for git operations
line: standard
priority: medium
depends_on: create-forge-package
plan: forge-package
---

## Objective

Switch `packages/cell` and `apps/genba` to consume `@repo/forge/git`, remove the duplicated git adapter from `packages/cell`, and document `@repo/forge` in architecture and boundary docs. The gh and glab adapters in `packages/cell` stay for now.

## Context

- `create-forge-package` introduces `packages/forge` (`@repo/forge`) with the flat unified `createForge()` client and subpath exports (`git`, `gh`, `glab`, `detect`, `types`).
- The forge adapters stay in `packages/cell` on purpose. `@repo/forge` writes `forge:start`, `forge:title` and `forge:issue:<key>` markers (`packages/forge/src/body.ts:3-5,50`, `packages/forge/src/cli.ts:63`). `packages/cell` writes `genba:start`, `genba:title` and `genba:andon:<slug>` (`packages/cell/src/domain/description.ts:1,15,118`, `packages/cell/src/adapters/forge/cli.ts:20`). Moving them would break open genba PRs and andon issues. A follow-up order makes the markers configurable.
- Current callers of cell's git adapter:
  - `packages/cell/src/runtime/deps.ts` and `packages/cell/src/probes.ts`
  - `apps/genba/src/__tests__/{doctor-mechanic,init}.test.ts` (importing `@repo/cell/adapters/git/git`) and `{checks,clean,doctor,update}.test.ts` (via `@repo/cell/probes`)
- `docs/architecture.md` and `docs/boundaries.md` document workspace layers and forbidden dependency edges.

## Requirements

- Add `@repo/forge: workspace:*` to `packages/cell/package.json`.
- Replace `packages/cell/src/adapters/git/` with thin wiring over `@repo/forge/git`.
- Update `packages/cell/src/runtime/deps.ts` and `packages/cell/src/probes.ts` to use it for git.
- Update `apps/genba/src/__tests__/doctor-mechanic.test.ts` and `apps/genba/src/__tests__/init.test.ts` so they no longer import deleted `@repo/cell/adapters/git/*` paths (use `@repo/cell/probes` or `@repo/forge/git`).
- Remove git adapter tests in `packages/cell/src/__tests__/` that `packages/forge` already covers.
- Update `docs/architecture.md` and `docs/boundaries.md` to include `packages/forge` in the layout and dependency graph. State that `packages/factory`, `packages/line`, `apps/hub` and `apps/web` must not depend on `@repo/forge`, and that cell uses forge for git only until the markers are unified.

## Unchanged

- All `genba` CLI commands, exit codes, output text and read-only probe behaviour.
- `packages/cell/src/adapters/forge/` (gh, glab, router, cli, detect), PR body formatting, human-text preservation, andon issue creation and updates, secret-guard checks.
- `packages/forge`.
- Dependency isolation: `packages/factory`, `packages/line`, `apps/hub` and `apps/web` stay free of `@repo/forge`.

## Verify first

- Check `packages/cell/eslint.config.mjs`, `packages/factory/eslint.config.mjs` and `apps/genba/eslint.config.mjs` for import-boundary rules that need to allow `@repo/forge` in `packages/cell` or forbid it in `packages/factory`.
- Check `.nitpick/config.ts` for whether `forge` must be an allowed decision-log scope (if edited, run `bun run nitpick:sync`).

## Out of scope

- Moving or changing gh, glab, router, cli or detect adapters.
- New git features beyond what `packages/cell` uses today.
- Changing `packages/factory` or `packages/line` runtime behaviour.

## Done when

- [ ] `packages/cell/src/adapters/git/` is removed and git runs through `@repo/forge/git`
- [ ] No import of a removed `@repo/cell/adapters/git/*` path remains in `apps/` or `packages/`
- [ ] `packages/cell/src/adapters/forge/` and `packages/forge` are unchanged
- [ ] `docs/architecture.md` and `docs/boundaries.md` reflect `packages/forge` and its dependency rules
- [ ] Every item under `Unchanged` still holds
- [ ] `bun run ci:verify` passes
- [ ] `bun run nitpick:check` passes
