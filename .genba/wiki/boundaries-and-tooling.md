---
title: Boundaries and Tooling
summary: Package import walls, lint/test pitfalls, build stamp caching, and nitpick/husky hooks
paths:
  - apps/genba/**
  - packages/**
  - .nitpick/**
  - turbo.json
sources:
  - docs/architecture.md
  - docs/boundaries.md
  - decisions/20261127-233315-docs-update-runtime-package-boundaries.md
  - decisions/20261128-181935-genba-isolate-operator-from-cell.md
  - decisions/20261129-130000-repo-add-main-guards.md
  - decisions/20261129-233049-genba-add-doctor-wiki-dream.md
  - decisions/20261130-004743-genba-move-mechanic-config.md
  - decisions/20261130-010832-repo-add-builder-lessons.md
  - decisions/20261130-103019-genba-fix-cached-build-stamp.md
  - decisions/20261130-104416-repo-fix-interrupted-test-cleanup.md
  - PR #48
  - PR #56
  - PR #57
verifiedAt: 631772f
---
# Boundaries and Tooling

See [Index](./index.md), [Cell Runtime and Guards](./cell-runtime-and-guards.md), and [Order Lifecycle and Factory](./order-lifecycle.md).

## Hard Import Walls (ESLint-Enforced)

- `packages/factory` never imports `packages/cell`, `packages/prompt`, `git`, `forge`, or AI runners (`packages/factory/eslint.config.mjs`).
- `packages/cell` never imports `packages/factory`, `packages/sqlite-kit`, or `apps/genba`; `packages/cell/src/domain/` stays pure with zero node/bun IO (`packages/cell/eslint.config.mjs`).
- `packages/line` is pure domain with zero IO.
- `apps/genba/src/cli/` never imports `@repo/factory/**`; `apps/genba/src/operator/` never imports `@repo/cell/**` or `@repo/factory/**` (`apps/genba/eslint.config.mjs`).
- `apps/genba`, `packages/factory`, and `packages/cell` never depend on `packages/nitpick`.

## Lint, Test & Hook Gotchas

- ESLint flags `as unknown as` (`no-restricted-syntax`) with `--max-warnings 0`; build real or partial adapters instead of double-casting in tests.
- `packages/cell` and `apps/genba` Vitest both transform `.md` text imports (`packages/cell/vitest.config.ts`).
- CI hosts have no runner CLIs (`claude`, `herdr`), but the local gate does. Tests must not probe the real PATH: use a stub binary or `createRunnerCatalog(async () => true)` (`.genba/lessons/builder.md`).
- `.agents/`, `.claude/`, `.cursor/`, `AGENTS.md`, `CLAUDE.md`, and `.mcp.json` are gitignored and generated from `.nitpick/` via `bun run nitpick:sync`.
- Commit-msg hook runs `bun run nitpick:check`, which verifies sync state, strict `rich-commit` format, and exactly one new staged `decisions/` ADR per non-decisions commit.
- One `decisions/` entry per order: a retry edits it. Body bullets are at most 240 characters. In Markdown tables, change only the needed rows, without re-padding (`.genba/lessons/builder.md`).
- `bun run ci:verify` runs Prettier, ESLint, TypeScript, Vitest (including e2e), and single-binary build across all packages.

## Test Temp Root and Cleanup

- Vitest uses one temp root per run (`packages/host/src/__tests__/support/temp-root.ts`); `turbo.json` passes `TMPDIR` through.
- A signal skips Vitest global teardown, so setup handles SIGINT and SIGTERM itself. It SIGKILLs the run's descendants and any process naming the root, removes the root, then re-raises the signal.

## Build Stamp

- The genba binary embeds `git rev-parse HEAD` as `GENBA_BUILD_COMMIT` (`apps/genba/package.json`).
- The commit is not part of the turbo cache key, so `@repo/genba#build` has `cache: false` in `turbo.json`. Keep it uncached, or a commit with an unchanged tree replays an old stamp.
