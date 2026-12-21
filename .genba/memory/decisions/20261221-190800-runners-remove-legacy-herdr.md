---
scope: runners
summary: Remove legacy herdr old runner and keep only core and headless
why: herdr-core (hc) replaces legacy herdr; keeping both added dead branches and config ambiguity
date: 2026-12-21
sources:
  - packages/line/src/manifest.ts
  - packages/runners/src/routing.ts
  - packages/runners/src/runner.port.ts
  - packages/cell/src/runtime/deps.ts
  - packages/factory/src/application/services/cells/cell-homes.ts
  - apps/genba/src/cli/services/doctor-probes.ts
tags: [runners, herdr, cleanup]
---

- Deleted `packages/runners/src/herdr.ts`, its unit test, and unused `packages/cell/src/__tests__/support/fake-herdr.ts`
- Narrowed `HerdrMode` in `packages/line/src/manifest.ts` to `false | 'core'`
  - Rejects `true` and `"old"` with a clear validation error instead of silently migrating to `"core"` (follows `wiki` removal convention; avoids failing users without `hc` running)
- Dropped `pane.mode` from `RunSpec` in `packages/runners/src/runner.port.ts` and legacy `pane` runner slot from `createRoutingRunner` in `packages/runners/src/routing.ts`
- Removed `createHerdrRunner` and `'old'` workspace-open branches from `cell/deps.ts`, `factory/cell-homes.ts`, `genba/standalone/main.ts`, and `genba/standalone/rebase.ts`
- Simplified `herdrCheck` in `apps/genba/src/cli/services/doctor-probes.ts` to probe only `hc server status --json`
