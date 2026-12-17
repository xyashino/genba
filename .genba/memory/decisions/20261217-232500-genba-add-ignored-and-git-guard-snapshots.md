---
scope: genba/cell
summary: Snapshot ignored files and .git state for role guards and restore
why: "git diff misses ignored files and .git mutations so read stations and forbidPaths: .git/** had blind spots"
date: 2026-12-17
sources:
  - packages/forge/src/git.ts
  - packages/cell/src/runtime/worktree-snapshot.ts
  - packages/cell/src/runtime/guard-validator.ts
  - packages/cell/src/runtime/station-operator.ts
tags: [cell, guards, git, worktree]
---

- Add gitDirs, ignoredPaths, worktreeBranches, listRefs, updateRef, and setHead to GitClient and GitPort.
- Snapshot ignored files (excluding .cell/), .git files (config, config.worktree, hooks, info/exclude, .git pointer), and refs (refs/heads/*, refs/tags/*, excluding other active linked worktree branches) at station start.
- Merge snapshot diff into guardViolations changedPaths using .git/<relative> paths so forbidPaths: .git/** and read-only guards trigger.
- Extend restoreWorktree on read stations to remove new ignored files, restore modified/deleted pre-existing ignored files, restore .git/config and .git/hooks/*, and clean/restore refs while keeping node_modules/ and .cell/.
