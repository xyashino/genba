---
title: Cell Runtime and Guards
summary: Order worktrees, checkpoint commits, ROLE.md guards, mechanic config, run archiving, and genba clean
paths:
  - packages/cell/**
  - packages/line/**
  - apps/genba/src/cli/commands/clean.ts
  - docs/lines-and-roles.md
  - docs/boundaries.md
sources:
  - docs/lines-and-roles.md
  - .genba/memory/decisions/20261128-180900-genba-fix-deleted-parent-branch-fallback.md
  - .genba/memory/decisions/20261129-104500-repo-fix-factory-stalls.md
  - .genba/memory/decisions/20261129-111457-genba-fix-andon-report.md
  - .genba/memory/decisions/20261129-213435-genba-add-clean-command.md
  - .genba/memory/decisions/20261129-215700-genba-add-brain-wiki.md
  - .genba/memory/decisions/20261130-004743-genba-move-mechanic-config.md
  - .genba/memory/decisions/20261130-020000-repo-add-doctor-all-findings.md
  - .genba/memory/decisions/20261130-021352-genba-fix-partial-logs-on-abort.md
  - .genba/memory/decisions/20261130-221410-genba-fix-windows-paths-quoting.md
  - docs/boundaries.md
verifiedAt: 6bc2628
---
# Cell Runtime and Guards

Full line and role reference: `docs/lines-and-roles.md`.

See [Index](./index.md), [Forge Delivery and Safety](./forge-delivery-and-safety.md), [Order Lifecycle and Factory](./order-lifecycle.md), and [Memory and Dream Consolidation](./memory-and-dream.md).

## Worktrees & Commits

- Each Order owns `.worktrees/<slug>/` and branch `genba/<slug>`; Cells (`cell-1..N`) are reusable slots that attach to an Order worktree per Job (`docs/boundaries.md`).
- Stacked child orders check `hasRemoteBranch(origin, parentBranch)` and fall back to `manifest.git.baseBranch` if the merged parent branch was deleted (`.genba/memory/decisions/20261128-180900-genba-fix-deleted-parent-branch-fallback.md`).
- Each write station owns one checkpoint commit (`packages/cell/src/runtime/station-operator.ts`); retries amend only that recorded commit, never commits made outside Genba.
- Force-with-lease push only replaces a remote branch still at the SHA Genba last pushed (`.genba/memory/decisions/20261129-104500-repo-fix-factory-stalls.md`).
- Paths written into station prompts and runner command lines use forward slashes; manifest folders and role rule paths are checked with `isEscapingPath` ([Windows paths](./boundaries-and-tooling.md)).

## Live `ROLE.md` Guards

- Roles are loaded from repo root (never the worktree) so agents cannot edit their own guards (`packages/cell/src/runtime/context.ts`).
- `requireDiff` checks changes since the order base (`orderPaths`), so a retry after finished edits can still report (`packages/cell/src/domain/role.ts`).
- `allowPaths` restricts edits to matching globs (used by `kaizen` for `.genba/memory/**`); `forbidPaths` blocks matching globs.
- A change under `manifest.memory` runs the memory check live: links, frontmatter, repo-file sources, replaced decisions (`packages/cell/src/domain/memory.ts`). A station changing only `decisions/` gets problems of its own files; any other memory change checks every page (`packages/cell/src/runtime/guard-validator.ts`).
- Note: `changedPaths` relies on git and does not catch ignored files or `.git/` writes (`issues/changed-paths-guard-blind-spots.md`).

## Mechanic and Doctor

- The mechanic agent is `job.line.mechanic ?? job.manifest.mechanic` (`packages/cell/src/runtime/mechanic-agent.ts`). Set the repo default in `.genba/config.json`; a line declares `mechanic` only to override it.
- An omitted config `mechanic` falls back to `DEFAULT_MECHANIC` (`packages/line/src/manifest.ts`).
- The doctor (audit) role must list every blocking finding in one audit and look for other cases of each defect, because new findings in later rounds used up audit retries. This role exists both built-in and in `.genba/roles/doctor.md`.

## Run Archiving & Summaries

- `archive()` copies `.cell/<station>/` and worktree hook logs (excluding `*.sh*` launchers, secrets redacted) to `.genba-local/runs/<orderId>/<stationId>/<jobId>/` (`packages/cell/src/runtime/loop.ts`).
- It runs before completion is reported, and when a job is stopped or aborted. A stopped job reports no completion; an archive error only adds an `archive failed` note.
- On delivery or escalation, Cell writes a deterministic `.genba-local/runs/<orderId>/summary.md` used by `genba dream`: stations, notes, and quoted order, report and commit message (2000 characters each, redacted; no commit on escalation).
- Each failed, blocked, environment-error or Mechanic result is appended to `failures.log` and listed in the summary notes.
- Crashed jobs (process killed before `archive()` runs) keep no logs.

## `genba clean`

- Removes run folders of `closed` PRs. Merged run folders stay for [`genba dream`](./memory-and-dream.md) (`apps/genba/src/cli/commands/clean.ts`).
- Removes a worktree and local `genba/<slug>` only for finished PR branches or branches merged into base. It keeps any with an open run, no commits of their own in the reflog, or uncommitted work.
- Ignored files count as work (e.g. `.env`), except known regenerable output such as `node_modules`, `dist`, and `.cell`.
- All PR statuses are read before any deletion. Orders are removed before run folders, which hold the PR evidence.
