---
title: Rewire packages/cell and apps/genba to @repo/forge
line: standard
priority: medium
depends_on: create-forge-package
plan: forge-package
---

## Objective

Switch `packages/cell` and `apps/genba` to consume `@repo/forge`, remove the duplicated `git` and `gh`/`glab` adapter implementations from `packages/cell`, and document `@repo/forge` in architecture and boundary docs.

## Context

- `create-forge-package` introduces `packages/forge` (`@repo/forge`) with the flat unified `createForge()` client and subpath exports (`git`, `gh`, `glab`, `detect`, `types`).
- Current callers of cell's git/forge adapters:
  - `packages/cell/src/runtime/deps.ts` and `packages/cell/src/probes.ts`
  - `apps/genba/src/cli/{main,context,commands/checks,commands/clean,commands/dream,commands/init}.ts` via `@repo/cell/probes`
  - `apps/genba/src/__tests__/{doctor-mechanic,init}.test.ts` (currently importing `@repo/cell/adapters/git/git`) and `{checks,clean,doctor,update}.test.ts` (via `@repo/cell/probes`)
- `docs/architecture.md` and `docs/boundaries.md` document workspace layers and forbidden dependency edges.

## Requirements

- Add `@repo/forge: workspace:*` to `packages/cell/package.json`.
- Replace `packages/cell/src/adapters/git/` and `packages/cell/src/adapters/forge/{cli,detect,gh,glab,router}.ts` with thin Genba wiring over `@repo/forge` (keeping Genba-specific `Body`/`Section` rendering, `andon` issue formatting, and `secret-guard` in `packages/cell`).
- Update `packages/cell/src/runtime/deps.ts` and `packages/cell/src/probes.ts` to build on `@repo/forge`.
- Update `apps/genba/src/__tests__/doctor-mechanic.test.ts` and `apps/genba/src/__tests__/init.test.ts` so they no longer import deleted `@repo/cell/adapters/git/git` paths (use `@repo/cell/probes` or `@repo/forge/git`).
- Remove redundant adapter tests in `packages/cell/src/__tests__/` that are now covered in `packages/forge`, while keeping Genba-specific cell integration tests (`andon` formatting, `secret-guard`, `mechanic-agent`).
- Update `docs/architecture.md` and `docs/boundaries.md` to include `packages/forge` in the workspace layout and dependency graph, and state that `packages/factory`, `packages/line`, `apps/hub`, and `apps/web` must not depend on `@repo/forge`.

## Unchanged

- All `genba` CLI commands, exit codes, output text, and read-only probe behaviour.
- PR body formatting, human-text preservation, Andon issue creation/updates, and secret-guard checks.
- Dependency isolation: `packages/factory`, `packages/line`, `apps/hub`, and `apps/web` remain free of `@repo/forge`.

## Verify first

- Check `packages/cell/eslint.config.mjs`, `packages/factory/eslint.config.mjs`, and `apps/genba/eslint.config.mjs` to see if any import-boundary rules need to allow `@repo/forge` in `packages/cell` or forbid it in `packages/factory`.
- Check `.nitpick/config.ts` (or decision-log scope config) to see if `forge` should be added as an allowed decision-log scope (if edited, run `bun run nitpick:sync`).

## Out of scope

- Adding new `git`, `gh`, or `glab` features beyond what `packages/cell` currently uses.
- Changing `packages/factory` or `packages/line` runtime behaviour.

## Done when

- [ ] `packages/cell/src/adapters/git/` and `packages/cell/src/adapters/forge/{cli,detect,gh,glab,router}.ts` are removed.
- [ ] `packages/cell` uses `@repo/forge` for all `git`, `gh`, and `glab` operations.
- [ ] No imports of deleted `@repo/cell/adapters/git/*` paths remain in `apps/` or `packages/`.
- [ ] `docs/architecture.md` and `docs/boundaries.md` reflect `packages/forge` and its dependency rules.
- [ ] Every item under `Unchanged` still holds.
- [ ] `bun run ci:verify` passes.
- [ ] `bun run nitpick:check` passes.
