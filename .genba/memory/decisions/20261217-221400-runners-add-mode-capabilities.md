---
scope: runners
summary: Add explicit headless and interactive mode capabilities to runners
why: Make headless vs interactive support explicit on RunnerAdapter and RunnerCatalogPort, reject unsupported headless runs, and parameterize protectedPrefixes on childEnvOf
date: 2026-12-17
---

- `RunnerAdapter` replaces mandatory `buildCommand` and `buildHeadlessCommand` with optional `buildHeadlessCommand?` and `buildInteractiveCommand?`
  - `claude` and `antigravity` define both `buildInteractiveCommand` and `buildHeadlessCommand`
  - `codex`, `cursor`, `copilot`, and `opencode` define only `buildHeadlessCommand`
- `RunnerCatalogPort` adds `supportsMode(name, mode)` for `'headless' | 'interactive'`
- `commandLine` returns `undefined` when `headless` is requested without `buildHeadlessCommand` (never falls back to interactive)
  - When `headless: false` is requested for a headless-only runner, it falls back to `buildHeadlessCommand` for `herdr` pane compatibility while `supportsMode(name, 'interactive')` stays `false`
  - `packages/cell` `station-operator.ts` checks `line === undefined` and throws a clear error
- `childEnvOf` accepts `protectedPrefixes` defaulting to `['GENBA_']`
