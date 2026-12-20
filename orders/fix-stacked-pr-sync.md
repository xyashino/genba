---
title: Prevent genba sync from marking stacked PRs merged before reaching base branch
line: standard
type: fix
priority: medium
---

## Objective

Update `genba sync` so a delivered PR is only marked `merged` when its PR merged into the repository's configured `baseBranch` (not an intermediate parent branch in a stack).

## Context

- `packages/forge/src/types.ts` defines `RemoteForgeClient.getPrStatus` returning `PrOutcome` (`'open' | 'merged' | 'closed'`) and `getPrInfo` returning `PrInfo` including `state` and `baseBranch`.
- `packages/forge/src/gh.ts` (`getPrStatus`, lines 274-281) only queries `gh pr view <n> --json state` and ignores `baseRefName`.
- `packages/forge/src/glab.ts` (`getPrStatus`, lines 301-308) only checks MR `state` and ignores `target_branch`.
- `apps/genba/src/cli/commands/sync.ts` calls `forge.getPrStatus(root, order.prNumber)` and posts `'merged'` or `'closed'` directly to `POST /orders/sync-prs`.
- `packages/factory/src/application/procedures/orders/sync-prs.procedure.ts` persists `status: outcome` and `prOutcome: outcome` for any `delivered` order in `updates`.

## Verify first

- Check `packages/cell/src/adapters/forge/forge.ts` to confirm how `manifest.git.baseBranch` is available to `sync.ts` via `manifestOf(deps, root)`.
- Check `packages/forge/src/gh.ts` and `packages/forge/src/glab.ts` implementations of `getPrInfo` to verify how they parse `baseBranch` without duplicating logic.
- Check existing tests for `sync` in `apps/genba/src/`.

## Requirements

- In `apps/genba/src/cli/commands/sync.ts`, use `forge.getPrInfo(root, order.prNumber)` (or extend the status check) to compare `info.baseBranch` against `manifest.git.baseBranch`.
- When `info.state === 'merged'` and `info.baseBranch !== manifest.git.baseBranch`, do NOT transition the order to `merged`; keep it `delivered` and report it separately in `SyncReport` (e.g. `open` or a new `stacked` / `unmergedBase` list in text and `--json` output, clearly explaining which base branch it merged into).
- When `info.state === 'merged'` and `info.baseBranch === manifest.git.baseBranch`, mark it `merged` as before.
- When `info.state === 'closed'`, mark it `closed` as before.
- Keep `genba queue` free of forge calls.

## Out of scope

- Automatically retargeting stacked PRs on GitHub/GitLab.
- Modifying `POST /orders/sync-prs` database schema.

## Done when

- A stacked child PR merged into its parent branch stays `delivered` after `genba sync` and is reported as not merged into `baseBranch`.
- A PR merged into `baseBranch` transitions to `merged` as before.
- A closed PR transitions to `closed` as before.
- `bun run check-types`, `bun run lint`, `bun run format:check`, and `bun run test` pass for touched packages.
