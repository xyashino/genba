---
title: Add herdr-core (hc) runner adapter and herdr mode config
line: feature
type: feat
priority: high
---

## Objective

Add a `herdr-core` (`hc`) adapter behind `RunnerPort` so agents run inside persistent `herdr-core` terminals visible in `herdr-app` and on headless VPS servers, selectable via `"herdr": false | "old" | "core"` in `.genba/config.json` (keeping `true` as a backwards-compatible alias for `"old"`).

## Context

- `packages/line/src/manifest.ts` line 117 currently defines `herdr: z.boolean().default(false)`.
- `packages/runners/src/herdr.ts` implements `createHerdrRunner` against the legacy `/usr/bin/herdr` CLI (`tab create`, `pane run`, `pane read`, `tab close`).
- `packages/runners/src/routing.ts` implements `createRoutingRunner(headless, pane)` routing on `spec.pane === undefined`.
- `packages/cell/src/runtime/context.ts` exports `herdrOf(deps)` (`deps.herdr ?? deps.manifest.herdr`).
- `packages/cell/src/runtime/deps.ts` wires `createHerdrRunner` and `createHerdrWorkspaces` into `cellDepsOf`.
- `packages/cell/src/runtime/station-operator.ts` uses `herdrOf(job)` to choose interactive vs headless runner mode and attach `spec.pane`.
- `apps/genba/src/cli/services/doctor-probes.ts` (`herdrCheck`) runs `herdr status server` when `manifest.herdr` is truthy.
- `apps/genba/src/cli/commands/doctor.ts` line 112 runs `herdrCheck` conditionally on `manifest.herdr`.
- `apps/genba/src/standalone/main.ts` and `apps/genba/src/standalone/rebase.ts` pass `herdr` overrides and call `herdrCheck`.
- `herdr-core` exposes the `hc` CLI (`run --bg`, `get`, `read`, `kill`, `rm`, `label`, `server status`) and runs headless on Linux/macOS/Windows without a GUI.

## Verify first

- Check `hc run --help`, `hc get --help`, `hc read --help`, `hc kill --help`, `hc rm --help`, and `hc server status` JSON output shapes on the target machine before coding flag names.
- Check whether `hc` should launch the existing `__exec` spec-file wrapper (preserving secret-redacted env allowlisting and exit/pid tracking) or pass `RunSpec` directly.
- Check `packages/cell/src/runtime/deps.ts` to confirm whether `cellDepsOf` has access to `manifest.herdr` or should select the pane runner per run or from config.
- Check `apps/genba/src/cli/commands/init.ts` and `packages/line/src/__tests__/` for existing tests asserting `herdr: boolean`.

## Requirements

- Config schema (`packages/line/src/manifest.ts`):
  - Add `HerdrMode = 'old' | 'core' | false` (or `export const herdrModeSchema`).
  - Accept `z.union([z.boolean(), z.enum(['old', 'core'])])` and normalize `true` -> `'old'` so existing `.genba/config.json` files continue working without migration.
  - Keep `false` as the default for tests/CI and repos without `herdr`.
- New adapter (`packages/runners/src/herdr-core.ts`):
  - Implement `createHerdrCoreRunner(deps): RunnerPort` using `hc`.
  - Start terminals in background with `hc run --bg`, `--cwd <cwd>`, `--name <tab>` (or sanitized label), and label metadata (`hc label` if supported on `run` or follow-up call) so `herdr-app` displays the order and station clearly.
  - Capture terminal output via `hc read --lines 500 <id>` into `spec.logPath` on finish/abort (best-effort, matching `createHerdrRunner`).
  - Implement `abort(handle)` via `hc kill <id>` + screen capture + process-group exit verification.
  - Implement `closeFinished()` via best-effort `hc rm <id>` after logs are archived (do not fail delivery if `hc rm` fails).
  - Never leak `GENBA_CELL_TOKEN`, `GENBA_DAEMON_URL`, or secrets into terminal labels or logs.
- Wiring (`packages/cell/src/runtime/`, `packages/runners/`):
  - Update `herdrOf` in `packages/cell/src/runtime/context.ts` and `CellDeps.herdr` / `CellWiring.herdr` to use `HerdrMode`.
  - Route `mode === 'old'` to `createHerdrRunner`, `mode === 'core'` to `createHerdrCoreRunner`, and `mode === false` to `createHeadlessRunner`.
  - Skip `createHerdrWorkspaces` (legacy `herdr` workspace locking) when `mode === 'core'`.
  - Keep `createHeadlessRunner` intact for CI, unit/E2E tests, and non-agent commands.
- Diagnostics (`apps/genba/src/cli/services/doctor-probes.ts`, `apps/genba/src/cli/commands/doctor.ts`):
  - Check `herdr status server` when mode is `'old'`.
  - Check `hc server status` when mode is `'core'`.
  - Update `apps/genba/src/standalone/rebase.ts` to probe the configured mode (falling back to headless when unavailable).
- Tests:
  - Add `packages/runners/src/__tests__/herdr-core-runner.test.ts` covering `start`, `wait`, `abort`, `read` log capture, `closeFinished` best-effort `hc rm`, and launch failure cleanup.
  - Add manifest tests verifying `false`, `true` (normalized to `'old'`), `'old'`, `'core'`, and invalid values.
  - Add doctor probe tests for `herdr: 'core'` passing and failing.

## Out of scope

- Removing `createHeadlessRunner` or `createHerdrRunner` (`old`).
- Direct OpenRPC socket client or live `apps/web` PTY streaming (follow-up phase).
- Multi-machine `hc machine add` scheduling inside Factory.

## Done when

- `.genba/config.json` accepts `"herdr": false | true | "old" | "core"` with `true` normalized to `"old"`.
- Running an order with `"herdr": "core"` launches agent terminals via `hc` visible in `herdr-app`, archives output to `spec.logPath`, and removes the finished terminal on deliver.
- Running with `"herdr": "old"` (or `true`) preserves existing `/usr/bin/herdr` behavior.
- `genba doctor` checks `hc server status` for `"core"` and `herdr status server` for `"old"`.
- `bun run check-types`, `bun run lint`, `bun run format:check`, and `bun run test` pass for touched packages.
