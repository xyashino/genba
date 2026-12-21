---
title: Simplify herdr config to boolean and detect hc in genba init
line: fast
type: refactor
priority: medium
---

## Objective

Simplify `herdr` in `.genba/config.json` to `boolean` (keeping `'core'` as a normalized alias for `true`) and make `genba init` detect whether `hc` is installed instead of hardcoding `herdr: false`.

## Context

- `packages/line/src/manifest.ts` defines `herdrModeSchema` as `z.union([z.literal(false), z.literal('core')])`, rejecting `herdr: true` after legacy `'old'` was removed in PR #163.
- `packages/cell/src/runtime/station-operator.ts` and other callers still check `herdr === 'core'`.
- `apps/genba/src/cli/commands/init.ts` currently hardcodes `herdr: false`.

## Verify first

- Check every reference to `herdrModeSchema`, `HerdrMode`, `=== 'core'`, and `!== false` across `packages/` and `apps/`.
- Check `apps/genba/src/cli/commands/init.ts` and `apps/genba/src/cli/services/doctor-probes.ts` to reuse the existing binary/probe check pattern when detecting `hc` in `init`.
- Check `.genba/config.json` and `apps/genba/src/__tests__/init.test.ts`, `packages/line/src/__tests__/manifest.test.ts`, and `config-migrate.test.ts`.

## Requirements

- In `packages/line/src/manifest.ts`:
  - Update `herdrModeSchema` to accept `boolean` or `'core'`, normalizing `'core'` to `true` (so `HerdrMode` / runtime type is `boolean`, or `true | false`).
  - Keep existing `config migrate` compatibility for `'core'`.
- Simplify `herdr === 'core'` branches in `packages/` and `apps/` to boolean checks.
- In `apps/genba/src/cli/commands/init.ts`:
  - Detect whether `hc` is available on `PATH` and set `herdr: true` when found, `herdr: false` otherwise.
- Update `.genba/config.json` only if needed (or keep `"core"` valid via the alias).
- Update unit tests in `@repo/line`, `@repo/cell`, and `@repo/genba` covering:
  - `herdr: true`, `herdr: false`, and legacy alias `herdr: 'core'` normalizing to `true`.
  - `genba init` writing `herdr: true` when `hc` is detected and `herdr: false` when absent.
- Add one ADR entry under `.genba/memory/decisions/` following `.agents/rules/decision-log.md`.

## Out of scope

- Removing or rewriting `packages/host/src/herdr-workspaces.ts` (handled in a separate order).
- Changing `packages/runners/src/herdr-core.ts` runtime behavior.

## Done when

- `herdr: true`, `herdr: false`, and `herdr: 'core'` (normalized to `true`) all validate cleanly.
- `genba init` sets `herdr: true` when `hc` is available and `false` otherwise.
- `bun run check-types`, `bun run lint`, `bun run format:check`, `bun run test`, and `bun run nitpick:check` pass for touched packages.
