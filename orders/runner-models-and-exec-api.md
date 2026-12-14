---
title: Add runtimes, built-in model probing, and exec facade to @repo/runners
line: feature
priority: medium
depends_on: runner-mode-capabilities
plan: runners-package
---

## Objective

Extend `@repo/runners` with `runtimes()` and `models(name)` discovery (wrapping each CLI's built-in models command where available) plus a high-level `exec()` facade that runs one agent in a clean, allowlisted environment.

## Context

- `runner-mode-capabilities` leaves `packages/runners` with pure adapters, `supportsMode()`, `RunnerPort` (`headless`, `herdr`, `routing`), and `childEnvOf` with configurable `protectedPrefixes`.
- Installed CLI `--help` outputs on this workspace:
  - `opencode models` lists available models (`opencode --help`).
  - `antigravity models` lists available models (`antigravity --help`).
  - `claude`, `codex`, `copilot`, and `cursor` do not expose a `models` subcommand in `--help`.

## Requirements

- Add `RuntimeInfo`, `ModelInfo`, and `ExecSpec` / `ExecResult` types in `packages/runners`.
- Add optional `buildModelsCommand?(): string[]` and `parseModels?(stdout: string): readonly ModelInfo[]` on `RunnerAdapter` (staying pure, no spawning inside individual provider files).
- Implement `buildModelsCommand` and `parseModels` on `opencode` and `antigravity`; omit them on `claude`, `codex`, `copilot`, and `cursor` (no hardcoded fake model lists).
- Inject an optional command-runner probe into `createRunnerCatalog(binaryProbe, commandProbe)` to implement:
  - `runtimes(): Promise<readonly RuntimeInfo[]>` (name, binary, installed, restrictsReadMode, modes, supportsModels)
  - `models(name): Promise<{ supported: boolean; models: readonly ModelInfo[] }>` (runs `buildModelsCommand()` with `childEnvOf({}, adapter.authEnv)` only when installed and supported)
- Add an `exec()` facade on `@repo/runners` that validates mode capability, builds `childEnvOf(...)`, runs via `headless` or `herdr` with timeout + process-group cleanup, and returns exit code + parsed `RunnerReport` + log/output.
- Re-export `RuntimeInfo`, `ModelInfo`, and catalog updates cleanly if `@repo/cell/probes` forwards `createRunnerCatalog`.

## Verify first

- Run `opencode models` and `antigravity models` locally (if authenticated) or inspect their exact output lines to verify `parseModels` format handling.
- Check `packages/cell/src/__tests__/memory-auto-update.test.ts` for any hand-rolled partial `RunnerCatalogPort` test doubles that need stubs for `runtimes` / `models` / `supportsMode`.

## Open decisions

- `models(name)` return shape when a runner has no built-in `models` command | default taken: `{ supported: false, models: [] }` rather than throwing or returning hardcoded aliases.

## Out of scope

- Caching models on disk or calling provider HTTP APIs directly with API keys.

## Done when

- [ ] `catalog.runtimes()` reports installed status, supported modes, and model-listing support for all registered runners
- [ ] `catalog.models('opencode')` and `catalog.models('antigravity')` wrap their built-in commands with `authEnv` filtering and parse stdout via `parseModels`
- [ ] `catalog.models('claude')` returns `{ supported: false, models: [] }` without spawning a process
- [ ] `exec()` runs an agent in a clean allowlisted env and enforces timeout and process-group abort
- [ ] Tests cover `runtimes()`, `models()`, and `exec()` with fake probes and stub binaries through the public interface
- [ ] `bun run ci:verify` passes
- [ ] `bun run nitpick:check` passes
