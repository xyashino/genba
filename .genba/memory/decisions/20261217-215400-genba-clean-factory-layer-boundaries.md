---
scope: genba/factory
summary: Align factory application layers and tighten ESLint boundaries
why: Separate pure domain logic from stateful application services and keep procedure engine schema-agnostic
date: 2026-12-17
---

- Move `waiting-on.ts` from `src/application/orders/` to `src/domain/waiting-on.ts` and narrow its order parameter to `OrderGate`
- Move stateful helpers from `src/application/orders/` and `src/application/cells/` into `src/application/services/orders/` and `src/application/services/cells/`
- Update all imports across `packages/factory/src/` and `packages/factory/test/support/test-app.ts`
- Add ESLint rule in `packages/factory/eslint.config.mjs` forbidding `zod`, `zod/*`, and `./schema/**` imports in `src/application/core/procedure.ts`
