---
title: Clean up codebase comments to match coding rule
line: standard
priority: high
---

## Objective

Audit and clean up comments across `apps/genba`, `packages/*`, and `scripts/` so source and test files follow rule 2 in `.nitpick/rules/coding.md`: omit comments by default, remove redundant/commented-out/changelog comments, and keep only comments that explain *why*.

## Context

- `.nitpick/rules/coding.md` rule 2 states: omit comments by default; write self-explanatory code instead; add a comment only to explain the *why* behind non-obvious logic, hidden constraints, or platform workarounds, never what the code already says; no commented-out code; no changelog or task references in comments.
- Workspaces live under `apps/genba` and `packages/` (`cell`, `contract-kit`, `contracts`, `eslint-config`, `factory`, `host`, `line`, `nitpick`, `prompt`, `sqlite-kit`, `typescript-config`). Root scripts live under `scripts/` (`install.mjs`, `install-release.sh`, `prepare.mjs`).
- `package.json` defines `bun run ci:verify` (`format:check`, `lint`, `check-types`, `test`, `build`) and `bun run nitpick:check`.

## Requirements

- Remove comments that restate code, signatures, or control flow (e.g. `/** Returns the user's name. */` above `getName()`, step-by-step narration, visual divider banners).
- Remove commented-out code blocks and inline dead code.
- Remove changelog, PR, issue, order, or task references in comments.
- Keep comments that explain *why* behind non-obvious logic, hidden constraints, invariants, or platform/runtime workarounds.
- Keep required tooling directives and file headers: shebangs (`#!/...`), `eslint-disable*`, `@ts-expect-error` / `@ts-ignore` (when already needed), `@vitest-environment`, coverage pragmas (`v8 ignore`), and license headers if present.
- Preserve comment strings inside test fixtures or string literals asserted by tests.

## Unchanged

- All runtime behaviour, public exports, types, CLI output, file formats, and error messages.
- Existing test assertions and test coverage.
- `.nitpick/rules/coding.md` and generated files (`.agents/`, `AGENTS.md`, `CLAUDE.md`).

## Verify first

- Scan `apps/genba`, `packages/*`, and `scripts/` for `//` and `/*` comments to identify non-compliant comments before editing.
- Check whether any tests assert exact source/fixture strings that include comments (especially in `packages/nitpick`, `packages/prompt`, or template fixtures) so those literals stay intact.

## Out of scope

- Changing runtime logic, renaming symbols, or refactoring declaration order (rule 3 in `.nitpick/rules/coding.md`).
- Editing `.nitpick/rules/coding.md`, `.genba/memory/`, `docs/`, `orders/`, or `issues/`.
- Running `bun run nitpick:sync` unless a `.nitpick/` file was touched (none should be).

## Done when

- [ ] No redundant, narration, commented-out-code, or changelog/task-reference comments remain in `apps/genba`, `packages/*`, or `scripts/`.
- [ ] Legitimate *why* comments and tooling directives remain intact.
- [ ] Every item under `Unchanged` still holds.
- [ ] Existing tests pass without edits to their assertions.
- [ ] `bun run ci:verify` passes.
- [ ] `bun run nitpick:check` passes.
