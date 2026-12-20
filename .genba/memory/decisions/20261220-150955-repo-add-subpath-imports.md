---
scope: repo
summary: "Enable package.json #* subpath imports across apps and packages"
why: Avoid consumer tsconfig path collisions while keeping ESLint import walls intact
date: 2026-12-20
---

- Added `"imports": { "#*": "./src/*" }` to `apps/genba`, `packages/factory`, `packages/cell`, `packages/forge`, and `packages/host`
- Rewrote 145 deep relative imports (`../../` or deeper) across 53 files to `#...` while leaving sibling `./` and cross-package `@repo/*` imports unchanged
  - Left `packages/factory/src/domain/__tests__/schedule.test.ts` import of `../../../test/support/standard-line.ts` relative because it targets outside `src/`
- Mirrored ESLint `no-restricted-imports` rules with escaped `\#...` patterns in `apps/genba`, `packages/cell`, and `packages/factory`
  - Escaped leading `#` as `\#` because gitignore-style `group` patterns treat raw `#` as comments
- Kept `packages/contract-kit/eslint.config.mjs` unchanged because it only restricts runtime modules, not relative paths
- Set `allowImportingTsExtensions: true` and `rewriteRelativeImportExtensions: false` in `apps/genba`, `packages/cell`, and `packages/factory` `tsconfig.json` (all `noEmit: true`) to prevent `TS2877` on `#.../*.ts` imports
