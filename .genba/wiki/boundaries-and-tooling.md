---
title: Boundaries and Tooling
summary: Package import walls, ESLint rules, Vitest text-import caveat, and nitpick/husky hooks
paths:
  - apps/genba/**
  - packages/**
  - .nitpick/**
sources:
  - docs/architecture.md
  - docs/boundaries.md
  - decisions/20261127-233315-docs-update-runtime-package-boundaries.md
  - decisions/20261128-181935-genba-isolate-operator-from-cell.md
  - decisions/20261129-130000-repo-add-main-guards.md
verifiedAt: 1906b4d
---
# Boundaries and Tooling

See [Index](./index.md) and [Cell Runtime and Guards](./cell-runtime-and-guards.md).

## Hard Import Walls (ESLint-Enforced)

- `packages/factory` never imports `packages/cell`, `packages/prompt`, `git`, `forge`, or AI runners (`packages/factory/eslint.config.mjs`).
- `packages/cell` never imports `packages/factory`, `packages/sqlite-kit`, or `apps/genba`; `packages/cell/src/domain/` stays pure with zero node/bun IO (`packages/cell/eslint.config.mjs`).
- `packages/line` is pure domain with zero IO.
- `apps/genba/src/cli/` never imports `@repo/factory/**`; `apps/genba/src/operator/` never imports `@repo/cell/**` or `@repo/factory/**` (`apps/genba/eslint.config.mjs`).
- `apps/genba`, `packages/factory`, and `packages/cell` never depend on `packages/nitpick`.

## Lint, Test & Hook Gotchas

- ESLint flags `as unknown as` (`no-restricted-syntax`) with `--max-warnings 0`; build real or partial adapters instead of double-casting in tests.
- `packages/cell` Vitest does not transform `with { type: 'text' }` on `.md` imports; read built-in `ROLE.md` files via `readFileSync` in cell unit tests (only `apps/genba` transforms text assets).
- `.agents/`, `.claude/`, `.cursor/`, `AGENTS.md`, `CLAUDE.md`, and `.mcp.json` are gitignored and generated from `.nitpick/` via `bun run nitpick:sync`.
- Commit-msg hook runs `bun run nitpick:check`, which verifies sync state, strict `rich-commit` format, and exactly one new staged `decisions/` ADR per non-decisions commit.
- `bun run ci:verify` runs Prettier, ESLint, TypeScript, Vitest (including e2e), and single-binary build across all packages; Vitest uses one temp root cleaned at teardown (`decisions/20261129-104500-repo-fix-factory-stalls.md`).
