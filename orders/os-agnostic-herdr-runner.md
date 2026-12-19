---
title: Replace bash herdr launcher with Bun-native __exec runner
line: standard
priority: medium
---

## Objective

Replace the POSIX-only `#!/bin/bash` and `env -i` launcher script in `packages/runners/src/herdr.ts` with a cross-platform Bun-native executor invoked via a hidden `genba __exec <spec-path>` command so `herdr` panes run identically on Linux, macOS, and Windows.

## Context

- `packages/runners/src/herdr.ts` currently writes a `#!/bin/bash` script (`launcherOf`) using `env -i`, `chmodSync(launcher, 0o700)`, and single-quote POSIX escaping, then calls `herdr pane run <paneId> "bash '<launcher>'"`.
- `apps/genba/src/bin.ts` lazily dispatches hidden internal verbs (`__daemon`, `__cell`) and exits with the returned status code.
- `packages/host/src/process/self.ts` exports `selfCommand()` which returns the argv prefix for re-invoking the current `genba` binary (compiled or from source).
- `packages/cell/src/runtime/deps.ts` calls `selfCommand()` and constructs `createHerdrRunner(...)`.
- `packages/runners/package.json` depends on `@repo/host` and `zod`; `apps/genba/package.json` currently does not list `@repo/runners` directly.
- Existing tests covering herdr execution: `packages/runners/src/__tests__/herdr-runner.test.ts` (directly executes the generated launcher with `bash`) and `apps/genba/src/__tests__/e2e.test.ts` (uses `packages/cell/src/__tests__/support/fake-herdr.ts`, which spawns `sh -c <cmd>`).

## Requirements

- Add a pane-exec module in `packages/runners/src/` (exported from `@repo/runners`) that defines the JSON spec schema (`cwd`, `env`, `command`, `args`, `pidFile`, `exitFile`) and a `runPaneSpec(specPath: string): Promise<number>` function.
- `runPaneSpec(specPath)` must:
  - Read and validate the spec JSON with Zod, then unlink `specPath` immediately before spawning the child so tokens in `env` do not remain on disk during the run.
  - Write `String(process.pid)` to `pidFile`.
  - Spawn `[command, ...args]` with `cwd`, the exact `env` object from the spec (no inherited parent env, replacing `env -i`), and inherited stdio so output renders live in the `herdr` pane.
  - Wait for the child to exit, write the numeric exit code (or `-1` if killed by signal / failed to spawn) to `exitFile`, and return that exit code.
  - On invalid/missing spec or spawn failure, write a non-zero exit code (`127`) to `exitFile` when `exitFile` is known and return `127`.
- Add hidden verb `__exec <specPath>` in `apps/genba/src/bin.ts` that lazily imports and runs `runPaneSpec(rest[0] ?? '')`.
- Update `HerdrDeps` in `packages/runners/src/herdr.ts` to accept `execCommand: readonly string[]` (e.g. `[...selfCommand(), '__exec']` wired in `packages/cell/src/runtime/deps.ts`).
- Update `createHerdrRunner` in `packages/runners/src/herdr.ts` to:
  - Write the private JSON spec file (`mode: 0o600` on POSIX, no `chmodSync` failure on Windows) instead of a `.sh` script.
  - Invoke `herdr pane run <paneId> <commandString>` using `execCommand` + `specPath` with OS-appropriate quoting (no `bash`, no `env -i`).
  - Keep `handle.marker` set to `specPath` so a restarted daemon still recognizes the process in the process list.
  - Clean up `specPath`, `pidFile`, and `exitFile` on startup failure and on `abort` (best-effort, ignoring already-unlinked `specPath`).
- Update `packages/runners/src/__tests__/herdr-runner.test.ts` so it tests `runPaneSpec` and `createHerdrRunner` without shelling out to `bash`:
  - Verify `GITHUB_TOKEN` (and other non-inherited parent env) is stripped while `PATH` and explicit `env` entries reach the child process.
  - Verify `specPath` is deleted before/during child execution, `pidFile` receives the PID, and `exitFile` receives the child's exit code.
  - Verify non-zero exit codes and missing/bad commands write `exitFile` and do not hang `runner.wait(handle)`.

## Unchanged

- `RunnerPort` interface (`start`, `abort`, `wait`) and `RunSpec` / `RunHandle` types in `packages/runners/src/runner.port.ts`.
- `herdr` tab lifecycle: `workspace` ensure, `tab create`, keeping the last finished tab open until the next agent starts, `pane read` screen capture on `abort`, and process-group `SIGTERM`/`SIGKILL` stop behavior.
- `childEnvOf` environment filtering rules and `protectedPrefixes` handling.
- All user-facing CLI commands and `genba --help` output (`__exec` stays hidden like `__daemon` and `__cell`).

## Verify first

- Check `.genba/memory/knowledge/boundaries.md` and `apps/genba/eslint.config.mjs` to confirm whether `apps/genba/src/bin.ts` may import `@repo/runners` directly (adding `@repo/runners: workspace:*` to `apps/genba/package.json`) or must route through `@repo/cell`.
- Check `packages/cell/src/__tests__/support/fake-herdr.ts` and `apps/genba/src/__tests__/e2e.test.ts` to ensure `fake-herdr.ts` executes the new `herdr pane run` command cleanly in e2e tests.

## Open decisions

- `HerdrDeps.execCommand`: default to required in `HerdrDeps` (wired from `selfCommand()` in `packages/cell/src/runtime/deps.ts`) rather than coupling `@repo/runners` to `genba`'s CLI verb name.
- `apps/genba/src/bin.ts` import path: default to importing `@repo/runners/pane-exec` directly if `boundaries.md` allows it; otherwise re-export via `@repo/cell`.

## Out of scope

- Replacing `herdr` itself or changing `packages/host/src/herdr-workspaces.ts`.
- Changing `packages/runners/src/headless.ts` or `packages/runners/src/exec.ts`.
- Windows process-group signaling changes in `packages/host/src/process/spawn.ts`.

## Done when

- [ ] No `#!/bin/bash`, `env -i`, or `bash` invocation remains in `packages/runners/src/herdr.ts` or `packages/runners/src/__tests__/herdr-runner.test.ts`.
- [ ] `genba __exec <specPath>` runs the target command with isolated `env`, unlinks `specPath` immediately, writes `pidFile`, and records the child exit code in `exitFile`.
- [ ] `packages/cell/src/runtime/deps.ts` wires `[...selfCommand(), '__exec']` into `createHerdrRunner`.
- [ ] Unit tests in `packages/runners/src/__tests__/herdr-runner.test.ts` cover env isolation, spec deletion, PID/exit-file writing, and error/non-zero exit paths without invoking `bash`.
- [ ] Existing herdr e2e tests in `apps/genba/src/__tests__/e2e.test.ts` pass.
- [ ] `bun run ci:verify` passes.
- [ ] `bun run nitpick:check` passes.
