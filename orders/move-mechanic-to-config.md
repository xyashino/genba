---
title: Move default mechanic agent config to .genba/config.json
line: standard
priority: medium
---

## Objective

Define the repo-wide `mechanic` agent once in `.genba/config.json` instead of repeating the same `mechanic:` block in every `.genba/lines/*.yml` file. Lines inherit `manifest.mechanic` by default and may still override `mechanic` per line when needed.

## Context

- Currently `packages/line/src/line.ts` requires `mechanic: agentSchema` on every line, so `apps/genba/src/builtin/lines/{fast,standard,feature,dream}.yml` and `.genba/lines/{fast,standard,feature}.yml` all duplicate the same block (`profile: mechanic`, `runner: claude`, `model: sonnet`, `timeout: 20m`, `permission: read`).
- `packages/line/src/manifest.ts` parses `.genba/config.json` via `repoManifestSchema`.
- `packages/cell/src/runtime/station-mechanic.ts` reads `job.line.mechanic` directly.
- `apps/genba/src/cli/commands/doctor.ts` collects agents via `lines.flatMap(agentsOf)`.
- `apps/genba/src/builtin/assets.ts` rewrites `line.mechanic` runner/model during `genba init`.

## Open decisions

- Per-line `mechanic` override: allow optional `mechanic` on `lineSchema` (line overrides `manifest.mechanic`), or forbid it in lines? Default: allow optional per-line override for backwards compatibility with existing repo lines.
- Default `manifest.mechanic` when omitted in older `.genba/config.json`: fall back to `{ profile: 'mechanic', runner: 'claude', model: 'sonnet', timeout: '20m', permission: 'read' }` in `repoManifestSchema` so existing configs keep working without manual edits.

## Out of scope

- Moving `operators` (builder, planner, doctor, kaizen) out of line YAML files.
- Changing mechanic retry or escalation scheduling in `packages/factory/src/domain/schedule.ts`.

## Done when

- [ ] `packages/line/src/line.ts` exports `agentSchema` (or shared agent schema) and makes `lineSchema.mechanic` optional; `agentsOf(line)` omits `mechanic` when absent
- [ ] `packages/line/src/manifest.ts` adds `mechanic` to `repoManifestSchema` with default `{ profile: 'mechanic', runner: 'claude', model: 'sonnet', timeout: '20m', permission: 'read' }`
- [ ] `packages/cell/src/runtime/station-mechanic.ts` resolves the mechanic agent as `job.line.mechanic ?? job.manifest.mechanic`
- [ ] `apps/genba/src/cli/commands/doctor.ts` validates `manifest.mechanic` (role, runner, read-mode support) alongside line agents
- [ ] `apps/genba/src/cli/commands/init.ts` writes `mechanic` into `.genba/config.json` (dropping `model` when the detected runner is not `claude`), and `apps/genba/src/builtin/lines/*.yml` + `apps/genba/src/builtin/assets.ts` remove duplicated `mechanic:` blocks from line templates
- [ ] `.genba/config.json` and `.genba/lines/*.yml` in this repo are updated to use the single `mechanic` block in `.genba/config.json`
- [ ] `docs/lines-and-roles.md` documents `mechanic` in `.genba/config.json` and optional per-line override
- [ ] Unit tests in `packages/line`, `packages/cell`, and `apps/genba` cover default inheritance, per-line override, `init`, and `doctor`
- [ ] One ADR entry added in `decisions/`
- [ ] `bun run ci:verify` passes
- [ ] `bun run nitpick:check` passes
