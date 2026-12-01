---
title: Boundaries and Tooling
summary: Import walls, lint/test pitfalls, nitpick rules and hooks, Windows paths, build stamp, and genba update
paths:
  - apps/genba/**
  - packages/**
  - .nitpick/**
  - turbo.json
  - docs/architecture.md
  - docs/boundaries.md
sources:
  - docs/architecture.md
  - docs/boundaries.md
  - .genba/memory/decisions/20261127-233315-docs-update-runtime-package-boundaries.md
  - .genba/memory/decisions/20261128-181935-genba-isolate-operator-from-cell.md
  - .genba/memory/decisions/20261129-130000-repo-add-main-guards.md
  - .genba/memory/decisions/20261129-233049-genba-add-doctor-wiki-dream.md
  - .genba/memory/decisions/20261130-004743-genba-move-mechanic-config.md
  - .genba/memory/decisions/20261130-010832-repo-add-builder-lessons.md
  - .genba/memory/decisions/20261130-103019-genba-fix-cached-build-stamp.md
  - .genba/memory/decisions/20261130-104416-repo-fix-interrupted-test-cleanup.md
  - .genba/memory/decisions/20261130-214946-nitpick-add-improve-factory-skill.md
  - .genba/memory/decisions/20261130-221410-genba-fix-windows-paths-quoting.md
  - .genba/memory/decisions/20261130-232729-genba-add-update-command.md
  - .genba/memory/decisions/20261201-002224-nitpick-simplify-rule-files.md
verifiedAt: 6bc2628
---
# Boundaries and Tooling

Full package and ownership reference: `docs/architecture.md`, `docs/boundaries.md`.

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
- CI hosts have no runner CLIs (`claude`, `herdr`), but the local gate does. Tests [must not probe the real PATH](../notes/testing/no-runner-clis-in-ci.md): use a stub binary or `createRunnerCatalog(async () => true)` (`.genba/lessons/builder.md`).
- `.agents/`, `.claude/`, `.cursor/`, `AGENTS.md`, `CLAUDE.md`, and `.mcp.json` are gitignored and generated from `.nitpick/` via `bun run nitpick:sync`.
- Commit-msg hook runs `bun run nitpick:check`, which verifies sync state, strict `rich-commit` format, and exactly one new staged `.genba/memory/decisions/` ADR per non-decisions commit. Genba's own commits [skip hooks](../notes/git/genba-commits-skip-hooks.md); on PRs CI runs the check over the range, allowing at most one new entry per commit.
- One `.genba/memory/decisions/` entry per order: a retry edits it. Body bullets are at most 240 characters. In Markdown tables, change only the needed rows, without re-padding (`.genba/lessons/builder.md`).
- `bun run ci:verify` runs Prettier, ESLint, TypeScript, Vitest (including e2e), and single-binary build across all packages.

## Test Temp Root and Cleanup

- Vitest uses one temp root per run (`packages/host/src/__tests__/support/temp-root.ts`); `turbo.json` passes `TMPDIR` through.
- A signal skips Vitest global teardown, so setup handles SIGINT and SIGTERM itself. It SIGKILLs the run's descendants and any process naming the root, removes the root, then re-raises the signal.

## Nitpick Rule Layout

- Prose rules live in one file per group, `.nitpick/rules/<group>.md`, mapped by `ruleFiles` in `.nitpick/config.ts`. Items are numbered `1. (A|O|D|I) text` lines. Only `msw-backend-mocks.md` is a separate rule file.
- `.genba/roles/builder.md` and `doctor.md` use `rules: ['*']`; hand-listed groups had drifted (`.genba/memory/decisions/20261201-002224-nitpick-simplify-rule-files.md`).
- The `improve-factory` skill covers watching and fixing runs; `supervise-orders` stays CLI only. Without a clear grant, pushes and daemon changes need a question; merges need an explicit ask (`.nitpick/skills/improve-factory/SKILL.md`).

## Windows Paths and Quoting

- Use `toPosixPath` and `isEscapingPath` from `@repo/line/runtime-paths` for prompt paths and path guards. `isEscapingPath` rejects POSIX roots, drive letters, UNC shares, and `..` with either separator.
- Detect a compiled binary with `isCompiledEntry` (`packages/host/src/process/self.ts`): the virtual root is `/$bunfs/` on POSIX and `B:/~BUN/` on Windows.
- `operatorCommandOf` quotes per platform (`packages/cell/src/runtime/prompt.ts`): double quotes on Windows, single quotes elsewhere.

## Build Stamp

- The genba binary embeds `git rev-parse HEAD` as `GENBA_BUILD_COMMIT` and the checkout root as `GENBA_SOURCE_DIR` (`apps/genba/package.json`).
- The commit is not part of the turbo cache key, so `@repo/genba#build` has `cache: false` in `turbo.json`. [Keep it uncached](../notes/build/genba-build-uncached.md), or a commit with an unchanged tree replays an old stamp.

## `genba update`

- Runs `git pull --ff-only`, `bun install --frozen-lockfile`, and `bun run build` in the Genba checkout, then replaces the running binary through `<target>.new` and a rename (`apps/genba/src/cli/commands/update.ts`).
- The checkout comes from `--repo`, then `GENBA_REPO`, then `GENBA_SOURCE_DIR`. It refuses a binary run from source, a dirty checkout, and a branch other than `main` (`--force` overrides only the branch).
- If the pulled `HEAD` equals the built commit, it reports up to date and leaves the daemon alone; `--force` rebuilds.
- An idle daemon is restarted at its desired cell count. Busy cells keep the old daemon unless `--force`; `--no-restart` skips daemon handling.
- After a failed stop, start, or scale, run the printed recovery command. A rerun only reports up to date, and the old cell count is not saved (`.genba/memory/decisions/20261130-232729-genba-add-update-command.md`).
- `runCli(argv, deps)` accepts injected `CliDeps`; update tests use a fake process port and a loopback fake daemon (`apps/genba/src/__tests__/update.test.ts`).
