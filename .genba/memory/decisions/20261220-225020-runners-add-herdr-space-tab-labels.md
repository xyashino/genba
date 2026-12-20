---
scope: runners/herdr-core
summary: Add herdr.space and herdr.tab labels to hc run
why: Let herdr-app auto-adopt and group hc terminals into spaces and tabs locally and on VPS hosts without CLI calls or watchers
sources:
  - packages/runners/src/herdr-core.ts
  - packages/runners/src/__tests__/herdr-core-runner.test.ts
tags: [herdr, herdr-core, runner, labels]
---

- Pass `--label herdr.space=<workspace>` and `--label herdr.tab=<tab>` on `hc run --bg` in `createHerdrCoreRunner` using the same `sanitizeLabel` output as `genba_workspace` and `genba_tab`.
- Reuse sanitized `spec.pane.workspace` and `spec.pane.tab` once per spawn so space stays stable per workspace and tab stays unique per station.
- Keep existing `hc rm` (`closeFinished`) and `hc kill` (`abort`) cleanup behavior unchanged with zero `herdr-app` CLI calls.
