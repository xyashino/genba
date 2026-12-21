---
title: herdr-app unnamed auto-adopted spaces and tabs
summary: Auto-adopted hc spaces and tabs need best-effort herdr-app rename calls to show real names
paths:
  - packages/runners/src/herdr-core.ts
  - packages/runners/src/__tests__/herdr-core-runner.test.ts
sources:
  - packages/runners/src/herdr-core.ts
  - packages/runners/src/__tests__/herdr-core-runner.test.ts
  - .genba/memory/decisions/20261221-191600-runners-rename-herdr-app-spaces.md
verifiedAt: 9cd1fac
---

# herdr-app unnamed auto-adopted spaces and tabs

`herdr-app` auto-adopts `hc` terminals carrying `herdr.space=<workspace>` and `herdr.tab=<tab>` labels, but creates unknown spaces unnamed (folder basename) and unknown tabs unnamed (numeric index `1`, `2`, ...).

In `createHerdrCoreRunner` (`packages/runners/src/herdr-core.ts`):

- `renameSpace(workspace)` calls `herdr-app do space.rename --id <workspace> --name <workspace>` once per workspace per runner instance (memoized in `renamedSpaces`).
- `renameTab(tab)` calls `herdr-app do tab.rename --id <tab> --name <tab>`.
- Both run after ensuring/spawning the `logs` terminal (`LOGS_TAB = 'logs'`) and after each station `hc run --bg`.
- Both swallow errors and non-zero exit codes silently so headless VPS runs without `herdr-app` stay unaffected; `hc` remains the sole execution runtime.
