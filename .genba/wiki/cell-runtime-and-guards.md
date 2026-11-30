---
title: Cell Runtime and Guards
summary: Order worktrees, checkpoint commits, live ROLE.md guards, and local run archiving
paths:
  - packages/cell/**
  - packages/line/**
sources:
  - docs/lines-and-roles.md
  - decisions/20261128-180900-genba-fix-deleted-parent-branch-fallback.md
  - decisions/20261129-104500-repo-fix-factory-stalls.md
  - decisions/20261129-111457-genba-fix-andon-report.md
  - decisions/20261129-215700-genba-add-brain-wiki.md
verifiedAt: 1906b4d
---
# Cell Runtime and Guards

See [Index](./index.md), [Forge Delivery and Safety](./forge-delivery-and-safety.md), and [Wiki and Dream Consolidation](./wiki-and-dream.md).

## Worktrees & Commits

- Each Order owns `.worktrees/<slug>/` and branch `genba/<slug>`; Cells (`cell-1..N`) are reusable slots that attach to an Order worktree per Job (`docs/boundaries.md`).
- Stacked child orders check `hasRemoteBranch(origin, parentBranch)` and fall back to `manifest.git.baseBranch` if the merged parent branch was deleted (`decisions/20261128-180900-genba-fix-deleted-parent-branch-fallback.md`).
- Each write station owns one checkpoint commit (`packages/cell/src/runtime/station-operator.ts`); retries amend only that recorded commit, never commits made outside Genba.
- Force-with-lease push only replaces a remote branch still at the SHA Genba last pushed (`decisions/20261129-104500-repo-fix-factory-stalls.md`).

## Live `ROLE.md` Guards

- Roles are loaded from repo root (never the worktree) so agents cannot edit their own guards (`packages/cell/src/runtime/context.ts`).
- `requireDiff` checks changes since the order base (`orderPaths`), so a retry after finished edits can still report (`packages/cell/src/domain/role.ts`).
- `allowPaths` restricts edits to matching globs (used by `kaizen` for `.genba/wiki/**`); `forbidPaths` blocks matching globs.
- Changed `.md` files inside `manifest.wiki` are checked live for broken relative wiki links (`packages/cell/src/runtime/guard-validator.ts`).
- Note: `changedPaths` relies on git and does not catch ignored files or `.git/` writes (`issues/changed-paths-guard-blind-spots.md`).

## Run Archiving & Summaries

- Before reporting completion, and also when a job is stopped or aborted mid-run, `archive()` copies `.cell/<station>/` and worktree hook logs (excluding `*.sh*` launchers, secrets redacted) to `.genba-local/runs/<orderId>/<stationId>/<jobId>/` (`packages/cell/src/runtime/loop.ts`).
- On delivery or escalation, Cell writes a deterministic `.genba-local/runs/<orderId>/summary.md` used by `genba dream`.
- Crashed jobs (process killed before `archive()` runs) keep no logs.
