---
title: Add rebaser role, rebase template line, and Cell rebase runtime support
line: feature
priority: high
plan: pr-rebase
depends_on: forge-pr-info-and-rebase-git
---

## Objective

Add a built-in `rebaser` role, a `rebase` template line (`rebaser -> quality-gate -> deliver` with `to: branch`), and Cell runtime support for rebasing an existing PR branch in a worktree while preserving its commits and force-with-lease safety.

## Context

- Built-in roles live in `packages/cell/src/builtin/roles/<name>/ROLE.md` and register in `packages/cell/src/builtin/registry.ts`.
- Template lines live in `apps/genba/src/builtin/lines/<name>.yml` and register in `apps/genba/src/builtin/registry.ts` (rendered by `apps/genba/src/builtin/assets.ts` during `genba init`).
- `packages/line/src/line.ts` already supports `deliver.to: 'branch'` and `deliver.requireAdr: false`.
- `packages/cell/src/runtime/worktree.ts` currently derives branch name via `orderBranchOf(slug)` (`genba/<slug>`), and `packages/cell/src/runtime/station-operator.ts` runs `checkpoint()` (`commitAll`) after every `write` operator station.
- `packages/cell/src/runtime/station-deliver.ts` currently deletes `orders/<slug>.md` before pushing and calls `pushBranch(job, workspace)` using `replacedBy(job, workspace.path)`.

## Verify first

- Check `packages/cell/src/runtime/guard-validator.ts` and `packages/cell/src/domain/role.ts` to confirm how role guards (`requireDiff`, etc.) validate worktrees when commits are preserved by `git rebase --continue`.
- Check `packages/cell/src/runtime/station-operator.ts` around `checkpoint()` and `runAgent()` to see how `herdr` mode and commit checkpointing are controlled.
- Check `apps/genba/src/builtin/registry.ts` and tests that assert the list of built-in lines or roles.

## Open decisions

- How to skip `checkpoint()` and `orders/<slug>.md` deletion during rebase runs | detect via a `rebase` / existing-branch mode on `CellDeps` (e.g. `branch?: string`, `skipOrderRemoval?: boolean`, `herdr?: boolean`) or a role guard/flag (`preserveCommits: true`), keeping normal order runs unchanged.

## Out of scope

- The `genba rebase` CLI command and daemon PR discovery (covered by `cli-genba-rebase-command`).
- Changing behavior of `fast`, `standard`, or `feature` lines.

## Done when

- [ ] Built-in `rebaser` role (`packages/cell/src/builtin/roles/rebaser/ROLE.md`, registered in `packages/cell/src/builtin/registry.ts`) instructs the agent to inspect conflict markers and commit intent, resolve conflicts, stage resolved files, run `git rebase --continue` until rebase completes, run checks, write `report.md`, and report `done` without force-pushing or rewriting unrelated commits
- [ ] Live guard rejects `genba operator done` for `rebaser` if `git.isRebaseInProgress(workspace.path)` is still `true` or the worktree has uncommitted changes
- [ ] `rebaser` station does not create an extra `checkpoint()` commit on top of the rebased commits
- [ ] Built-in `rebase` template line (`apps/genba/src/builtin/lines/rebase.yml`, registered in `apps/genba/src/builtin/registry.ts`) defines `rebaser -> quality-gate -> deliver` with `deliver.to: branch` and `deliver.requireAdr: false`, and `genba init` writes `.genba/lines/rebase.yml` alongside existing lines
- [ ] Cell runtime (`CellDeps`, `worktree.ts`, `station-deliver.ts`, `station-operator.ts`) supports:
  - targeting an explicit existing PR branch name (instead of only `genba/<slug>`) when provided
  - skipping `orders/<slug>.md` deletion during `deliver.to: branch` rebase delivery
  - preserving `replaces` SHA for force-with-lease push
  - overriding `herdr` mode per run so rebase runs can open a temporary `herdr` workspace even when `.genba/config.json` has `herdr: false`
- [ ] Tests cover `rebaser` role rendering/guards (rejects in-progress rebase and dirty tree, passes on clean completed rebase), `rebase` line parsing/init, and `deliver.to: branch` force-with-lease push without deleting `orders/<slug>.md`
- [ ] `bun run test` passes
- [ ] `bun run lint` passes
- [ ] `bun run check-types` passes
- [ ] `bun run format:check` passes
