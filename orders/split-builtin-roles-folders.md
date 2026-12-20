---
title: Split builtin roles into builtin and suggest folders
line: standard
type: refactor
priority: medium
---

## Objective

Reorganize `packages/cell/src/builtin/roles/` into two subfolders, `builtin/` (`mechanic`, `kaizen`, `rebaser`) and `suggest/` (`planner`, `builder`, `doctor`), and update the import paths in `packages/cell/src/builtin/registry.ts`.

## Context

Currently all six built-in roles sit flat under `packages/cell/src/builtin/roles/`:

- `builder/ROLE.md`
- `doctor/ROLE.md`
- `kaizen/ROLE.md`
- `mechanic/ROLE.md`
- `planner/ROLE.md`
- `rebaser/ROLE.md`

`packages/cell/src/builtin/registry.ts` imports all six files directly and exports `BUILTIN_ROLES` and `BuiltinRoleName`.

## Requirements

- Move required system roles into `packages/cell/src/builtin/roles/builtin/`:
  - `mechanic/ROLE.md`
  - `kaizen/ROLE.md`
  - `rebaser/ROLE.md`
- Move suggested line roles into `packages/cell/src/builtin/roles/suggest/`:
  - `planner/ROLE.md`
  - `builder/ROLE.md`
  - `doctor/ROLE.md`
- Update the six import paths in `packages/cell/src/builtin/registry.ts`.
- Verify no other file references the old `builtin/roles/<name>/ROLE.md` paths and update any that do.

## Unchanged

- `BUILTIN_ROLES` keys (`planner`, `builder`, `doctor`, `kaizen`, `mechanic`, `rebaser`), values, and `BuiltinRoleName` type stay identical.
- Contents of every `ROLE.md` file stay identical.
- `.genba/config.json`, `repoManifestSchema`, and runtime role lookup behavior are unchanged.

## Out of scope

- Adding `builtin: {}` to `.genba/config.json` or changing `repoManifestSchema` (handled by `add-builtin-roles-config`).
- Changing target-repo `.genba/roles/` paths.

## Done when

- `packages/cell/src/builtin/roles/builtin/{mechanic,kaizen,rebaser}/ROLE.md` exist.
- `packages/cell/src/builtin/roles/suggest/{planner,builder,doctor}/ROLE.md` exist.
- No flat `packages/cell/src/builtin/roles/<name>/` directories remain.
- `packages/cell/src/builtin/registry.ts` imports from the new paths.
- `bun run test`, `bun run lint`, `bun run check-types`, and `bun run format:check` pass for `@repo/cell` and any other touched package.
