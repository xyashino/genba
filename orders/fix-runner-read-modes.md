---
title: Fix read mode for codex, antigravity and opencode runners
line: feature
priority: high
plan: hardening
---

## Objective

Make read-mode stations work reliably with `codex` (without blocking loopback `genba operator` calls) and add real read-mode restriction flags for `antigravity` and `opencode` so they can run read roles on `standard` and `feature` Lines.

## Context

- `packages/cell/src/adapters/runners/codex.ts` passes `--sandbox read-only` in read mode, which blocks loopback HTTP calls to `genba operator` (`issues/codex-read-only-blocks-operator.md`).
- `packages/cell/src/adapters/runners/antigravity.ts` and `packages/cell/src/adapters/runners/opencode.ts` set `restrictsReadMode: false` and emit the same argv for `read` and `write`, so `packages/cell/src/runtime/station-operator.ts` refuses them for read roles (`issues/antigravity-opencode-ignore-read-mode.md`).
- `agy --help` documents `--mode plan` and `--sandbox`.

## Verify first

- Test real `codex exec` on the host in read mode to confirm whether `--sandbox read-only` blocks `genba operator` loopback calls, and test candidate alternatives (e.g. custom codex sandbox/permission config allowing loopback only, or MCP/file-based operator channel if needed).
- Test `agy --mode plan` (and `--sandbox`) with a real prompt to confirm whether it blocks file edits while allowing `genba operator` calls and writing role output files.
- Check `opencode --help` / `opencode run --help` for read-only / plan / tool-restriction flags.

## Requirements

- Update `packages/cell/src/adapters/runners/codex.ts` so read-mode jobs prevent repository edits while still allowing `genba operator` calls (or document and wire the verified mechanism).
- Update `packages/cell/src/adapters/runners/antigravity.ts` to pass verified read-mode restriction flags (`--mode plan`, etc.) and set `restrictsReadMode: true` once verified.
- Update `packages/cell/src/adapters/runners/opencode.ts` with verified read-mode flags and `restrictsReadMode: true` if supported by the CLI; if `opencode` genuinely has no read-only CLI flag, keep `restrictsReadMode: false` and document the limitation clearly.
- Update unit tests in `packages/cell/src/__tests__/runners.test.ts` to assert the exact read-mode argv and `restrictsReadMode` values for all runners.
- Close `issues/codex-read-only-blocks-operator.md` and `issues/antigravity-opencode-ignore-read-mode.md` (and update `issues/README.md` and `issues/read-mode-guarantee-differs-per-runner.md` as appropriate).

## Open decisions

- If `codex` cannot allow loopback inside `--sandbox read-only` without `workspace-write`: default is to use the strictest verified codex config that still allows `genba operator`, backed by `guardViolations` + `restoreWorktree` as the deterministic safety net, and record the guarantee level in `docs/lines-and-roles.md`.

## Out of scope

- Changing `claude`, `cursor`, or `copilot` read-mode flags.
- Changing how `guardViolations` detects `.git/` or ignored files (handled in `detect-ignored-and-git-guard-writes`).

## Done when

- `packages/cell/src/__tests__/runners.test.ts` covers the updated read-mode commands and `restrictsReadMode` flags.
- Live probe results for `codex`, `agy`, and `opencode` are documented in the ADR and reflected in `issues/`.
- `bun run test`, `bun run lint`, `bun run check-types`, `bun run format:check`, and `bun run nitpick:check` pass.
- One ADR entry is added in `.genba/memory/decisions/`.
