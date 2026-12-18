---
scope: runners
summary: Extract @repo/runners package from @repo/cell
why: Isolate CLI runner ports, adapters, and child env filtering into a shared Layer 0 package
date: 2026-12-14
sources:
  - packages/runners/package.json
  - packages/cell/package.json
  - .genba/memory/knowledge/architecture.md
tags: [runners, cell, architecture]
---

- Created `packages/runners` (`@repo/runners`) depending only on `@repo/host` and `zod`
- Moved `runner.port.ts`, `child-env.ts`, and all 12 runner adapter files from `packages/cell` to `packages/runners/src/`
- Moved `child-env`, `headless-runner`, `herdr-runner`, and `runners` tests to `packages/runners/src/__tests__/`
- Added `@repo/runners: workspace:*` to `packages/cell` and updated runtime, probe, and test imports
- Updated `apps/genba` tests to import `createRunnerCatalog` from `@repo/cell/probes`
- Added `runners` scope to `.nitpick/config.ts` and documented `packages/runners` in `.genba/memory/knowledge/architecture.md`
