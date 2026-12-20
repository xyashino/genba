---
title: Add package.json subpath imports (#*) for internal imports in apps and packages
line: standard
type: refactor
priority: low
---

## Objective

Enable native `package.json` subpath imports (`"#*": "./src/*"`) across `apps/genba` and workspace packages so deep internal imports use `#...` without colliding across packages, while keeping `@repo/*` for cross-package imports and preserving all ESLint import boundaries.

## Context

- `packages/typescript-config/base.json` uses `"moduleResolution": "Bundler"`, `"module": "ESNext"`, and `"rewriteRelativeImportExtensions": true`, with no `paths` aliases.
- Workspace packages (such as `packages/factory/package.json` and `packages/line/package.json`) export TypeScript sources directly (`"./src/*.ts"`) and are type-checked with `tsc --noEmit` (no emitted JS/DTS).
- Using `@/*` inside `packages/*` via `tsconfig.json` `paths` breaks consumer `tsc --noEmit` because TypeScript resolves `@/*` against the consumer's `tsconfig.json`; `package.json` `"imports"` resolves strictly within each package.
- ESLint import walls (`no-restricted-imports`) exist in:
  - `apps/genba/eslint.config.mjs`
  - `packages/cell/eslint.config.mjs`
  - `packages/contract-kit/eslint.config.mjs`
  - `packages/factory/eslint.config.mjs`

## Verify first

- Check `bun --bun vitest run` and `bun build --compile` in `apps/genba` both resolve `"imports": { "#*": "./src/*" }` cleanly (including `.ts` extensions in `#` specifiers).
- Read `packages/cell/eslint.config.mjs` and `packages/contract-kit/eslint.config.mjs` to list every restricted relative pattern that needs a matching `#...` pattern.
- Check whether `packages/factory/eslint.config.mjs`'s `**/adapters/**`, `**/db/**`, and `**/application/**` globs already match `#adapters/...`, `#db/...`, and `#application/...` or need explicit `#` patterns.

## Requirements

- Add `"imports": { "#*": "./src/*" }` to `package.json` in `apps/genba` and any package with internal imports (`packages/factory`, `packages/cell`, and others with multi-level `src/` trees).
- Update `no-restricted-imports` rules in:
  - `apps/genba/eslint.config.mjs` (add `#cli/**`, `#operator/**`, `#standalone/**` alongside `../cli/**`, `../operator/**`, `../standalone/**`).
  - `packages/cell/eslint.config.mjs` (mirror every restricted relative pattern with `#...`).
  - `packages/contract-kit/eslint.config.mjs` (mirror every restricted relative pattern with `#...`).
  - `packages/factory/eslint.config.mjs` (ensure `#adapters/**`, `#db/**`, `#application/**`, and `#application/core/schema/**` are blocked where required).
- Rewrite parent-directory relative imports (`../../` or deeper) to `#...` (with `.ts` extension, matching existing repo style). Leave simple sibling `./` imports as `./` and cross-package imports as `@repo/*`.
- Add ESLint tests or verify with `bun run lint` that a forbidden `#...` import is rejected by the boundary rules.

## Unchanged

- All runtime behavior, CLI flags, HTTP contracts, and public `@repo/*` package exports remain identical.
- `packages/typescript-config/base.json` stays free of global `@/*` `paths`.

## Out of scope

- Changing cross-package `@repo/*` import names.
- Adding `@/*` `tsconfig.json` path aliases.

## Done when

- `tsc --noEmit`, `eslint`, `prettier`, and `vitest` pass across the monorepo (`bun run ci:verify` or `bun run turbo run //#format:check lint check-types test build --ui=stream`).
- Compiled binary build in `apps/genba` succeeds and runs `--help`.
- ESLint boundary rules block forbidden `#...` imports in `apps/genba`, `packages/cell`, `packages/contract-kit`, and `packages/factory`.
