---
scope: runners
summary: Add logs tab and where label to herdr-core runner
why: Match legacy herdr runner parity by grouping one logs terminal per workspace and exposing tab labels in hc ls
date: 2026-12-21
sources:
  - packages/runners/src/herdr-core.ts
  - packages/runners/src/__tests__/herdr-core-runner.test.ts
---

- Add `--label where=<workspace> / <tab>` using sanitized labels on station terminals in `createHerdrCoreRunner`
- Check live logs terminal with `hc ls --json --label genba=true --label genba_workspace=<workspace> --label herdr.tab=logs` before spawning
- Spawn logs terminal once per workspace with `hc run --bg` and `genba`, `herdr.space`, `herdr.tab=logs`, and `where=<workspace> / logs` labels
  - Parse `logsCommand` into argv with `splitCommand` instead of invoking a shell, preserving quoted paths and blocking injection
  - Treat `logs` spawn errors as best-effort so station `start()` still succeeds
- Keep logs terminal alive during `closeFinished()`
