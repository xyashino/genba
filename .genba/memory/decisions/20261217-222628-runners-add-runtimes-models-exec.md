---
scope: runners
summary: Add runtimes, model probing, and exec facade to runners
why: Expose installed runner capabilities, built-in model discovery, and a clean-env exec API with timeout cleanup
date: 2026-12-17
sources:
  - packages/runners/src/catalog.ts
  - packages/runners/src/exec.ts
  - packages/runners/src/ports/runner.port.ts
---

- `RunnerCatalogPort` gains `runtimes()` and `models(name)` backed by an injectable `CommandProbe`
- Only `opencode` and `antigravity` implement `buildModelsCommand` and `parseModels`; others return `{ supported: false, models: [] }` without spawning
- `exec()` validates runner mode, filters env via `childEnvOf` with `protectedPrefixes`, enforces `timeoutMs` with process-group abort, and returns `RunnerReport` plus output
