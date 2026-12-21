---
scope: genba
summary: Simplify herdr config to boolean and detect hc in genba init
why: Only herdr-core (hc) remains after legacy runner removal; boolean config with core alias and init detection remove needless string checks
date: 2026-12-21
sources:
  - packages/line/src/manifest.ts
  - packages/cell/src/runtime/station-operator.ts
  - apps/genba/src/cli/commands/init.ts
  - apps/genba/src/cli/commands/doctor.ts
  - apps/genba/src/cli/services/doctor-probes.ts
  - apps/genba/src/standalone/rebase.ts
tags: [genba, herdr, config, init]
---

- Changed `herdrModeSchema` in `packages/line/src/manifest.ts` to accept `boolean` or `'core'`, normalizing `'core'` to `true` (`HerdrMode` is `boolean`)
  - Kept `config migrate` compatibility for `'core'` and kept rejecting `'old'` and invalid values
- Simplified `herdr === 'core'` and `!== false` branches to boolean checks in `station-operator.ts`, `doctor.ts`, and `rebase.ts`
- Updated `herdrCheck` failure detail in `apps/genba/src/cli/services/doctor-probes.ts` to say `herdr: true`
- Updated `runInit` in `apps/genba/src/cli/commands/init.ts` to probe `hc --version` via `deps.process.run` and write `herdr: true` when found, `false` otherwise
- Left `.genba/config.json` with `"herdr": "core"` because the alias remains valid
