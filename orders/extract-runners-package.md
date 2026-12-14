---
title: Extract @repo/runners package from packages/cell
line: standard
priority: high
plan: runners-package
---

## Objective

Move runner ports, process environment filtering, and all CLI runner adapters out of `packages/cell` into a shared `packages/runners` (`@repo/runners`) package, and rewire `packages/cell` and `apps/genba` onto it with no behaviour change.

## Context

- `packages/cell/src/adapters/runners/` holds 12 files: `antigravity.ts`, `catalog.ts`, `claude.ts`, `codex.ts`, `copilot.ts`, `cursor.ts`, `headless.ts`, `herdr.ts`, `json-lines.ts`, `opencode.ts`, `routing.ts`, `runner.ts`.
- Their only relative dependency outside `runners/` and `packages/cell/src/ports/runner.port.ts` is `packages/cell/src/adapters/process/child-env.ts`, which has zero imports and is used only by `headless.ts`, `herdr.ts`, and `packages/cell/src/__tests__/child-env.test.ts`.
- Callers outside those adapters:
  - `packages/cell/src/probes.ts`, `packages/cell/src/runtime/deps.ts`, `packages/cell/src/runtime/context.ts`, `packages/cell/src/runtime/station-operator.ts`
  - `packages/cell/src/__tests__/{loop-archive,loop-local-run,mechanic-agent,memory-auto-update,runner-job}.test.ts`
  - `apps/genba/src/cli/{context,main}.ts` (via `@repo/cell/probes`)
  - `apps/genba/src/__tests__/update.test.ts` (via `@repo/cell/probes`) and `apps/genba/src/__tests__/{doctor-mechanic,init}.test.ts` (importing `@repo/cell/adapters/runners/catalog`)
- `docs/architecture.md` documents package layers and dependency rules.

## Requirements

- Create `packages/runners` (`@repo/runners`) matching workspace package conventions (`packages/forge/package.json`), depending only on `@repo/host`, `zod`, and workspace devConfigs.
- Move `packages/cell/src/ports/runner.port.ts`, `packages/cell/src/adapters/process/child-env.ts`, and `packages/cell/src/adapters/runners/*` into `packages/runners/src/`.
- Move `packages/cell/src/__tests__/{child-env,headless-runner,herdr-runner,runners}.test.ts` into `packages/runners/src/__tests__/`, keeping `runner-job.test.ts` in `packages/cell`.
- Add `@repo/runners: workspace:*` to `packages/cell/package.json` and update `packages/cell` imports and `@repo/cell/probes` re-exports.
- Update `apps/genba/src/__tests__/{doctor-mechanic,init}.test.ts` so they no longer import deleted `@repo/cell/adapters/runners/*` paths.
- Update `docs/architecture.md` to add `packages/runners` and show that `packages/runners` does not depend on `@repo/forge`, `@repo/line`, `@repo/prompt`, `@repo/factory`, or `@repo/sqlite-kit`.

## Unchanged

- All `genba` CLI commands, exit codes, `ROLE.md` rendering, and Station execution behaviour.
- All runner CLI flags, `authEnv` patterns, `restrictsReadMode` values, `childEnvOf` allowlist behaviour, and `parseOutput` reports.
- `@repo/cell/probes` public exports (`createRunnerCatalog`, `RunnerCatalogPort`).
- Dependency isolation: `packages/factory` and `packages/line` stay free of `@repo/runners` and `@repo/cell`.

## Verify first

- Check `.nitpick/config.ts` decision-log `scopes` allowlist (`runners` may need to be added, then run `bun run nitpick:sync`).
- Check `packages/cell/src/__tests__/headless-runner.test.ts` and `herdr-runner.test.ts` for any shared helpers in `packages/cell/src/__tests__/support/` before moving tests.
- Check whether `apps/genba/package.json` needs `@repo/runners: workspace:*` directly if its tests import `@repo/runners` instead of `@repo/cell/probes`.

## Out of scope

- Changing runner adapter interfaces, execution modes, model probing, or `childEnvOf` semantics.

## Done when

- [ ] `packages/runners` exists with `RunnerPort`, `RunnerCatalogPort`, `childEnvOf`, and all 6 CLI adapters
- [ ] `packages/cell/src/adapters/runners/`, `packages/cell/src/adapters/process/child-env.ts`, and `packages/cell/src/ports/runner.port.ts` are removed
- [ ] No import of deleted `@repo/cell/adapters/runners/*` or `@repo/cell/ports/runner.port` paths remains in `apps/` or `packages/`
- [ ] `docs/architecture.md` reflects `packages/runners` and its dependency edges
- [ ] Every item under `Unchanged` still holds
- [ ] `bun run ci:verify` passes
- [ ] `bun run nitpick:check` passes
