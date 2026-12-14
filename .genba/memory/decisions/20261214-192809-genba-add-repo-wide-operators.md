---
scope: genba
summary: Add repo-wide operators in .genba/config.json with per-line overrides
why: Configure mechanic, dream kaizen, and line operator runners and models once in .genba/config.json instead of duplicating across line files
date: 2026-12-14
tags: [config, lines, operators, dream, mechanic]
---

- Added `operators` map and `DEFAULT_OPERATORS` (`planner`, `builder`, `doctor`, `kaizen`) to `repoManifestSchema` in `packages/line/src/manifest.ts`
  - Top-level `mechanic` falls back to `operators.mechanic` before `DEFAULT_MECHANIC`
- Updated `parseLine` in `packages/line/src/line.ts` to accept repo-wide operators, make line `operators` optional, and support partial overrides (including `model: null` to clear an inherited model)
- Wired `manifest.operators` through `loadLine` (`packages/cell`), `createLineLoader` (`packages/factory`), and `genba doctor`
- Moved `dream` into `BUILTIN_LINES` (`genba init` writes `.genba/lines/dream.yml`), removed the `fallbackLine` special case so all lines live in `.genba/lines/`, and added `doctor` checks for `defaults.line` (fail) and `dream.yml` (warn)
- Updated `genba init`, built-in line templates, repo `.genba/config.json` and `.genba/lines/*.yml` (including `dream.yml`), and `docs/lines-and-roles.md`
