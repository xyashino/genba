---
scope: runners/herdr-core
summary: Add herdr-core (hc) runner adapter and herdr mode config
why: Run agents in persistent hc terminals on desktop and headless VPS while keeping legacy herdr and headless modes intact
sources:
  - packages/line/src/manifest.ts
  - packages/runners/src/herdr-core.ts
  - packages/runners/src/routing.ts
  - packages/cell/src/runtime/deps.ts
  - apps/genba/src/cli/services/doctor-probes.ts
tags: [herdr, herdr-core, runner, config]
---

- Extend manifest `herdr` to `HerdrMode` (`false | 'old' | 'core'`), normalizing legacy `true` to `'old'` and keeping `false` default.
- Add `createHerdrCoreRunner` reusing the `0o600` `__exec` `PaneSpec` wrapper so env allowlisting, pid tracking, and exit codes match `createHerdrRunner`.
- Launch terminals with `hc run --bg --json --no-parent --no-notify`, sanitized `--name`, and non-secret `genba*` labels; never pass tokens or daemon URLs in flags or logs.
- Capture output with `hc read --lines 500` on finish/abort, stop with `hc kill` plus process-group signals, and remove finished terminals best-effort with `hc rm`.
- Route `pane.mode === 'core'` to `createHerdrCoreRunner` in `createRoutingRunner`; skip legacy `herdr` workspace locking when mode is `'core'` or `false`.
- Probe `hc server status --json` in `genba doctor` and `genba rebase` when mode is `'core'`, and `herdr status server` when mode is `'old'`.
