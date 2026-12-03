---
title: Detect ignored file and .git writes in role guards
line: standard
priority: high
plan: hardening
---

## Objective

Close the blind spots in live `ROLE.md` guards so ignored-file mutations and `.git/` writes inside a worktree are detected by `guardViolations` and cleaned up by `restoreWorktree` on read stations.

## Context

- `packages/cell/src/runtime/guard-validator.ts` calls `job.git.changedPaths(workspace.path, startSha)` (`packages/cell/src/adapters/git/git.ts`) to compute `changedPaths` for `validateRoleGuards`.
- `git status` / `git diff` ignores gitignored files and does not report mutations inside `.git/` (or the worktree's gitdir), so `forbidPaths: .git/**` never triggers and read stations can leave behind ignored or `.git/` changes after `restoreWorktree` (`issues/changed-paths-guard-blind-spots.md`).

## Verify first

- Read `packages/cell/src/adapters/git/git.ts` (`changedPaths`, `discardChanges`, `resetHard`) and `packages/cell/src/runtime/station-operator.ts` to see how worktree snapshots and `.cell/` directories are managed during a station run.
- Verify how git worktrees store their `.git` file and linked gitdir (`git rev-parse --git-dir`) so detecting `.git/` mutations covers both regular repos and linked worktrees.

## Requirements

- Snapshot ignored files (excluding `.cell/` and changeover-owned build/dependency caches like `node_modules/` if present before station start) and worktree gitdir state (refs, config, hooks, index metadata) at station start, and diff against that snapshot in `guardViolations`.
- Report any new/modified/deleted ignored files outside `.cell/` and any unauthorized `.git/` mutations in `changedPaths` (using `.git/<relative>` paths so existing `forbidPaths: .git/**` rules trigger naturally).
- Update `restoreWorktree` in `packages/cell/src/runtime/guard-validator.ts` to also remove ignored files created during a read-only station (without deleting pre-existing `node_modules/` or `.cell/`).
- Remove `issues/changed-paths-guard-blind-spots.md` and its row in `issues/README.md`.

## Open decisions

- Pre-existing ignored directories such as `node_modules/`: default is to diff against a station-start snapshot (path + mtime/size or hash) so pre-existing dependencies from `changeover.worktree` do not cause false positives.

## Out of scope

- OS-level filesystem sandboxing (mount namespaces, bubblewrap, or containers).

## Done when

- Tests in `packages/cell/src/__tests__/` prove that writing a gitignored file or modifying `.git/config` / `.git/hooks/` during a station is caught by `guardViolations` and triggers `forbidPaths: .git/**` and read-only violations.
- Tests prove `restoreWorktree` removes newly created ignored files from a read station while preserving pre-existing `node_modules/` and `.cell/` outputs.
- `issues/changed-paths-guard-blind-spots.md` is removed from `issues/` and `issues/README.md`.
- `bun run test`, `bun run lint`, `bun run check-types`, `bun run format:check`, and `bun run nitpick:check` pass.
- One ADR entry is added in `.genba/memory/decisions/`.
