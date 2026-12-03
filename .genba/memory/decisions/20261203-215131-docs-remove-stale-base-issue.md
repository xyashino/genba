---
scope: docs
summary: Remove resolved worktree base issue from issues
why: Worktrees now start from origin/<base> when it exists, so the open issue is done
---

- Deleted `issues/worktree-base-can-be-stale.md` and its index row
- `worktreeAdd` starts from `origin/<base>` when the remote ref exists, else the local branch
