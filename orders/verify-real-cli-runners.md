---
title: Verify real CLI runners and forge commands end to end
line: standard
priority: high
plan: hardening
---

## Objective

Verify live execution of Genba's runner adapters (`claude`, `codex`, `antigravity`, `cursor`, `opencode`, `copilot`) and forge adapters (`gh`, `glab`) against real installed binaries on a throwaway repo, fix any argv or output-parsing mismatches found, and record verified support status.

## Context

- `issues/real-cli-behaviour-unverified.md` notes E2E tests in `apps/genba/src/__tests__/e2e.test.ts` use fake `claude` and fake `gh` binaries.
- Runner adapters live in `packages/cell/src/adapters/runners/` (`claude.ts`, `codex.ts`, `antigravity.ts`, `cursor.ts`, `opencode.ts`, `copilot.ts`, `catalog.ts`).
- Forge adapters live in `packages/cell/src/adapters/forge/` (`gh.ts`, `glab.ts`, `router.ts`).
- `genba test pr` exists in `apps/genba/src/cli/commands/test.ts` for live forge PR/issue verification.

## Verify first

- Check which runner and forge binaries are installed on the host (`claude`, `codex`, `agy`, `cursor-agent`, `opencode`, `copilot`, `gh`, `glab`) and record their versions.
- Run a real single-order `claude` flow (`genba run <order> --once`) in a throwaway git repo to confirm headless JSON output, `genba operator done`, interactive argv, and heredoc guidance.
- Probe each other installed runner's real `--output-format json` / `--json` stdout schema against `parseOutput` in `packages/cell/src/adapters/runners/`.

## Requirements

- Add an opt-in live verification command or script (never run by default in `bun run test`) that exercises installed runners against a disposable local git repo and validates:
  - headless command exits cleanly and calls `genba operator done`,
  - `parseOutput` extracts session/usage fields from real stdout,
  - interactive command builds valid argv for the installed CLI version.
- Fix any broken flags, prompt ordering, or JSON output schema mismatches uncovered in `packages/cell/src/adapters/runners/*.ts` and `packages/cell/src/adapters/forge/*.ts`, adding unit tests with sanitized real output fixtures in `packages/cell/src/__tests__/runners.test.ts` and `forge.test.ts`.
- Document verified runner/forge versions and any remaining unverified CLIs in `docs/` (and close or update `issues/real-cli-behaviour-unverified.md` and `issues/README.md`).

## Open decisions

- Uninstalled CLIs on the verification machine (e.g. `glab`, `cursor-agent`): default is to mark them explicitly as unverified in docs rather than blocking this order.

## Out of scope

- Running live paid LLM calls in GitHub Actions PR CI.
- Changing runner read-mode sandboxing (handled in `fix-runner-read-modes`).

## Done when

- At least `claude` and every other runner installed on the host pass a real headless run calling `genba operator done`, with sanitized real-output parser tests in `packages/cell/src/__tests__/runners.test.ts`.
- `issues/real-cli-behaviour-unverified.md` and `issues/README.md` are removed (if all installed tools pass) or narrowed to only unverified binaries.
- `bun run test`, `bun run lint`, `bun run check-types`, `bun run format:check`, and `bun run nitpick:check` pass.
- One ADR entry is added in `.genba/memory/decisions/`.
