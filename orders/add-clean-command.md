---
title: Add genba clean command for local branches, worktrees, and closed runs
line: standard
priority: medium
---

## Objective

Add `genba clean [--dry-run] [--json]` to prune local `genba/*` branches, leftover `.worktrees/<slug>` folders, and `.genba-local/runs/<orderId>/` directories whose Forge PR/MR is already `closed` (unmerged) or `merged` (branches/worktrees only; merged run summaries stay until `genba dream` consolidates them).

## Context

- `apps/genba/src/cli/main.ts` routes CLI commands and parses flags via `parseArgs`.
- `packages/cell/src/ports/git.port.ts` provides `worktreeRemove(repoRoot, path)` and `deleteBranch(repoRoot, branch)`.
- `packages/cell/src/ports/forge.port.ts` provides `getPrStatus(cwd, prNumber)` returning `'open' | 'merged' | 'closed'`.
- `packages/line/src/cells.ts` provides `RUNS_DIR`, `orderRunsDirOf`, and `runSummaryPathOf`; `packages/line/src/branch.ts` provides `orderBranchOf`; `packages/line/src/runtime-paths.ts` provides `WORKTREES_DIR`.

## Open decisions

- Safety for unpushed/untracked branches: only delete a local `genba/<slug>` branch and `.worktrees/<slug>` when a matching `summary.md` has a `prNumber` whose Forge status is `merged` or `closed`, OR when the branch is already an ancestor of `origin/<baseBranch>` (`git merge-base --is-ancestor`). Never delete branches with active `open` PRs or unknown local-only WIP branches.
- Merged `.genba-local/runs/<orderId>/`: keep them during `genba clean` so `genba dream` can still consolidate them; delete only `closed` run folders.

## Out of scope

- Deleting remote branches on GitHub or GitLab.
- Touching `.genba-local/genba.db` or daemon state.

## Done when

- [ ] `genba clean [--dry-run] [--json]` is wired in `apps/genba/src/cli/main.ts` and documented in `USAGE`
- [ ] Removes `.genba-local/runs/<orderId>/` for runs whose Forge PR status is `closed`
- [ ] Removes `.worktrees/<slug>` and local branch `genba/<slug>` when its PR is `merged` or `closed`, or when the branch is already merged into `origin/<baseBranch>`
- [ ] Preserves open PR branches/worktrees, unknown unmerged local branches, and merged run folders waiting for `genba dream`
- [ ] `--dry-run` reports what would be removed without deleting anything
- [ ] Unit tests in `apps/genba/src/__tests__/clean.test.ts` cover closed PR cleanup, merged branch cleanup, open PR preservation, and `--dry-run`
- [ ] One ADR entry added in `decisions/`
- [ ] `bun run ci:verify` passes
- [ ] `bun run nitpick:check` passes
