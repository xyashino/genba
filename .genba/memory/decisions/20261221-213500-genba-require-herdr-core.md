---
scope: genba
summary: Require herdr-core for all AI agent runs
why: Single runner path removes headless agent branching and silent fallback
date: 2026-12-21
sources:
  - packages/line/src/manifest.ts
  - packages/cell/src/runtime/station-operator.ts
  - apps/genba/src/cli/commands/doctor.ts
  - apps/genba/src/standalone/rebase.ts
---

- Set `herdrModeSchema` to literal `'core'` and default `manifest.herdr` to `'core'`.
  - Normalize legacy `herdr: false` and `herdr: true` to `'core'` in `migrateManifestConfig`.
  - Reject `'old'` and invalid strings with `use "core"`.
- Remove `herdr` runtime switch from `CellDeps`, `CellWiring`, `runAgent`, and `RunOptions`.
  - Always pass `headless: false` and `pane` for AI agent runs; preserve warm retry and cold fallback.
  - Keep non-agent shell gates and hooks on plain non-PTY `createHeadlessRunner()` (no `spec.pane`).
- Update `genba init` to always write `herdr: 'core'`.
- Update `genba doctor` to always check `hc server status --json` with `hc server start` guidance.
- Remove headless agent fallback in `genba rebase`; fail fast when `hc` is down on conflict while keeping clean fast-path independent of `hc`.
