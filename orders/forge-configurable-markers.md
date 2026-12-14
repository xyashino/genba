---
title: Make @repo/forge markers configurable and move cell PR and andon adapters onto it
line: feature
priority: medium
depends_on: rewire-cell-git-to-forge
---

## Objective

`createForge()` in `@repo/forge` takes the managed-marker prefix (default `forge`) and the issue label. `packages/cell` then builds its PR/MR and andon adapters on `@repo/forge` with prefix `genba`, so existing `genba:*` PRs and andon issues keep working, and the duplicated gh/glab adapters leave `packages/cell`.

## Context

- `rewire-cell-git-to-forge` moves only git operations to `@repo/forge/git`. The gh/glab/router/cli/detect adapters in `packages/cell/src/adapters/forge/` stay because the markers differ.
- `@repo/forge` hardcodes `forge:start`, `forge:end` and `forge:title` in `packages/forge/src/body.ts:3-5,50`, and `forge:issue:<key>` in `packages/forge/src/cli.ts:63`.
- `packages/cell` writes `genba:start`, `genba:title` (`packages/cell/src/domain/description.ts:1,15,118`) and `genba:andon:<slug>` with label `genba:andon` (`packages/cell/src/adapters/forge/cli.ts:10,20`).
- Open genba PRs and andon issues carry `genba:*` markers. A switch to `forge:*` would break them and create duplicate issues.

## Verify first

- Read `packages/forge/src/` (`createForge`, `gh.ts`, `glab.ts`, `body.ts`, `cli.ts`) and `packages/cell/src/adapters/forge/` and list what cell does that forge does not (Body/Section fitting, andon label, secret-guard). Keep Genba-specific parts in `packages/cell`.
- Check whether `packages/forge` already has a hook for the issue label. If not, add it with the prefix option.
- Check `packages/cell/eslint.config.mjs` and `docs/boundaries.md` still forbid `@repo/forge` in `packages/factory`, `packages/line`, `apps/hub`, `apps/web`.

## Open decisions

- Option name and shape: one `markers: { prefix, issueLabel }` option on `createForge()` | default taken: that shape, defaults `forge` and the current forge label.
- Body/Section fitting: stays in `packages/cell` and is applied before the text reaches forge | default taken: stay in cell, no new forge hook.

## Out of scope

- Changing any marker text that cell writes today.
- Services outside `packages/cell` and `packages/forge`, except test imports in `apps/genba`.
- Merging or editing the open `create-forge-package` PR.

## Unchanged

- Every `genba` CLI command, exit code and output text.
- PR body formatting, text a human wrote around the markers, andon issue creation and update, secret-guard checks.
- Forge default behaviour: with no option, markers stay `forge:*`.

## Done when

- [ ] With no option, `createForge()` writes and reads `forge:*` markers exactly as before
- [ ] With prefix `genba`, a body holding `genba:start`, `genba:title` and `genba:andon:<slug>` is updated in place and the text around the markers is kept
- [ ] A broken `genba:*` marker leaves the body unchanged and returns the existing warning
- [ ] `packages/cell/src/adapters/forge/{cli,detect,gh,glab,router}.ts` are replaced by wiring over `@repo/forge`
- [ ] Adapter tests now covered by `packages/forge` are removed from `packages/cell`; andon formatting, secret-guard and mechanic-agent tests stay
- [ ] `docs/architecture.md` and `docs/boundaries.md` describe the marker option and the cell dependency
- [ ] Tests cover each behaviour above through the public interface
- [ ] `bun run test` passes for `packages/forge`, `packages/cell`, `apps/genba`
- [ ] `bun run lint` passes for the same packages
- [ ] `bun run check-types` passes for the same packages
- [ ] `bun run format:check` passes
