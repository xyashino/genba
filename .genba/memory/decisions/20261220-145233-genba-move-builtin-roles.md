---
scope: genba
summary: Group mechanic, kaizen, and rebaser under config builtin
why: Keep Genba-invoked roles in one required manifest section instead of split keys and fallbacks
date: 2026-12-20
tags: [config, manifest, builtin]
sources:
  - packages/line/src/manifest.ts
  - apps/genba/src/cli/commands/init.ts
  - apps/genba/src/standalone/rebase.ts
---

- Require `builtin.{mechanic, kaizen, rebaser}` in `repoManifestSchema` with no legacy fallback
- Replace `DEFAULT_MECHANIC` and `memoryOperatorOf` with `DEFAULT_BUILTIN` and `operatorsOf`
- Read `mechanic` and `kaizen` from `manifest.builtin`; resolve line operators via `operatorsOf(manifest)`
- Drop `DEFAULT_OPERATORS.rebaser` synthesis from `genba rebase`
- Probe all `manifest.builtin` roles in `doctor-probes.ts`
- Emit `builtin` from `genba init` and keep line operators (`planner`, `builder`, `doctor`) in `operators`
- Move `mechanic` and `kaizen` into `builtin` and add `rebaser` in `.genba/config.json`
