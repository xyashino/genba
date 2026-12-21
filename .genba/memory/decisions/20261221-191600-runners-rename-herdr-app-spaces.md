---
scope: runners
summary: Rename herdr-app spaces and tabs best-effort
why: Auto-adopted hc spaces and tabs default to folder basename and numeric index in herdr-app without explicit renames.
date: 2026-12-21
sources:
  - packages/runners/src/herdr-core.ts
  - packages/runners/src/__tests__/herdr-core-runner.test.ts
tags: [herdr-core, herdr-app, ux]
---

- Add `renameSpace` and `renameTab` helpers in `createHerdrCoreRunner` using `deps.process.run`.
  - `renameSpace` runs `herdr-app do space.rename --id <workspace> --name <workspace>` once per workspace per runner instance.
  - `renameTab` runs `herdr-app do tab.rename --id <tab> --name <tab>`.
  - Swallow all errors and non-zero exit codes silently so headless VPS runs stay unaffected.
- Invoke rename helpers after ensuring or spawning the `logs` terminal and after each station `hc run --bg`.
- Keep `hc` as sole execution runtime; never depend on `herdr-app` for lifecycle operations.
