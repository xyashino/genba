---
title: Add explicit headless and interactive mode capabilities to @repo/runners
line: standard
priority: medium
depends_on: extract-runners-package
plan: runners-package
---

## Objective

Make headless and interactive execution modes explicit capabilities on `RunnerAdapter` and `RunnerCatalogPort` in `packages/runners`, so headless runs only when the provider supports it and callers handle unsupported modes explicitly.

## Context

- `extract-runners-package` moves `RunnerAdapter`, `RunnerCatalogPort`, `childEnvOf`, and the 6 provider adapters (`claude`, `antigravity`, `codex`, `cursor`, `copilot`, `opencode`) into `packages/runners`.
- Before extraction, `RunnerAdapter` (`packages/cell/src/adapters/runners/runner.ts`) required both `buildCommand` and `buildHeadlessCommand`, and `createRunnerCatalog().commandLine()` selected via `options.headless ?? true`.
- Only `claude` and `antigravity` have distinct interactive TUI commands; `codex`, `cursor`, `copilot`, and `opencode` aliased `buildCommand` to the same headless batch `buildArgv`.
- `childEnvOf` in `packages/cell/src/adapters/process/child-env.ts` hardcoded `PROTECTED_PREFIX = 'GENBA_'`.

## Requirements

- Replace mandatory `buildCommand` + `buildHeadlessCommand` on `RunnerAdapter` with optional `buildHeadlessCommand?(spec)` and `buildInteractiveCommand?(spec)`.
- Keep `buildInteractiveCommand` on `claude` and `antigravity`; keep `buildHeadlessCommand` on all 6 adapters (omitting `buildInteractiveCommand` on `codex`, `cursor`, `copilot`, and `opencode` unless a true interactive command is added).
- Expose `supportsMode(name, mode)` (for `'headless' | 'interactive'`) on `RunnerCatalogPort`.
- Update `commandLine(name, promptFile, options)` so requesting `'headless'` when the adapter lacks `buildHeadlessCommand` returns `undefined` (or throws/reports a typed error—keep caller handling consistent across `packages/cell` and `apps/genba`).
- When interactive mode (`headless: false`) is requested for a runner that only defines `buildHeadlessCommand`, document and handle the fallback explicitly (either fail or fall back to headless-in-pane with explicit status so callers know).
- Parameterize `protectedPrefixes` on `childEnvOf` (defaulting to `['GENBA_']`) so `packages/cell` keeps current behaviour and future callers can protect their own prefixes.

## Unchanged

- All existing `genba` CLI commands and `genba run --once` behaviour for the 6 built-in runners.
- Read/write permission flags and `authEnv` lists for all 6 runners.

## Verify first

- Check `packages/cell/src/runtime/station-operator.ts` and `apps/genba/src/cli/services/doctor-probes.ts` to see how `catalog.commandLine(..., { headless: !job.manifest.herdr })` and doctor checks behave when `herdr: true` is used with `codex`, `cursor`, `copilot`, or `opencode`.
- Check existing runner tests in `packages/runners` for assertions calling `commandLine(..., { headless: false })`.

## Open decisions

- Behaviour when `headless: false` (`herdr: true`) is requested for a headless-only runner (`codex`, `cursor`, `copilot`, `opencode`) | default taken: keep existing `herdr: true` compatibility by falling back to `buildHeadlessCommand` inside the `herdr` pane, while `supportsMode(name, 'interactive')` reports `false` and `headless: true` never falls back to interactive.

## Out of scope

- Model listing (`models()`) and `runtimes()` API.

## Done when

- [ ] `RunnerAdapter` uses optional `buildHeadlessCommand?` and `buildInteractiveCommand?`
- [ ] `RunnerCatalogPort` exposes `supportsMode(name, mode)` for `'headless' | 'interactive'`
- [ ] Requesting `headless: true` on an adapter without `buildHeadlessCommand` is rejected cleanly without falling back to interactive
- [ ] `childEnvOf` accepts `protectedPrefixes` with `['GENBA_']` as the default
- [ ] Tests cover mode capabilities, unsupported-headless rejection, and `protectedPrefixes` through the public interface
- [ ] `bun run ci:verify` passes
- [ ] `bun run nitpick:check` passes
