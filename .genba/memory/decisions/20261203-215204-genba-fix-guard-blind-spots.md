---
scope: genba
summary: Detect ignored file and .git writes in role guards
why: Read stations passed guards while ignored files and .git state changed, leaving them behind
date: 2026-12-03
sources:
  - packages/cell/src/runtime/guard-validator.ts
  - packages/cell/src/adapters/git/git.ts
  - packages/cell/src/domain/role.ts
---

- Snapshot at station start: `GitPort.workspaceState` (fingerprints) and `GitPort.gitFilesBackup` (bytes and mode of `.git/config` and `.git/hooks/*`)
- Ignored files outside `.cell/` and `.git/` join `changedPaths`, so `forbidPaths` and read-only guards see them
- Fingerprinted `.git/` state: `config`, `hooks/*`, the checked-out branch tip, and the index as `ls-files --stage` (stat refreshes do not count)
- `.git/` is the common dir, shared by linked worktrees; `.git/config` skips `branch.*` entries, which other Cells write on every push
- Refs are scoped to the checked-out branch: other worktrees' ref writes, new branches and `packed-refs` are not seen, since other Cells move them in the same window (trade-off)
- Read-only stations write `.git/config` and hooks back from the backup when their fingerprint changed; hook files they created are removed
- Read-only stations remove ignored files they created; pre-existing `node_modules/` and `.cell/` stay
- Not restored: pre-existing ignored files a read station edits or deletes; they fail the guard. `reset --hard` already restores the branch tip and index
- A read-only station that writes ignored caches fails the guard when it reports (`operator done` is refused), before cleanup
- `allowPaths` skips gitignored files that are not tracked, since `git add --all` never commits them; a force-added ignored file is checked; `.git/` changes still must match it
- Not tracked: reflog, `info/`, `config.worktree`; a read station can change them unseen
- Restoring `.git/config` keeps the current `branch.*` sections and takes the rest from the backup; other non-branch keys another Cell writes in that window are reverted too
- A commit by a station shows as a change of the checked-out branch ref; built-in roles forbid commits, so this is latent
