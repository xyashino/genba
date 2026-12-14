---
scope: genba/cell
summary: Isolate agy runner sessions to worktree via --new-project
why: Without --new-project, agy attaches to existing active workspace instead of worktree cwd
tags: [cell, runners, antigravity]
---

- Add `--new-project` to `antigravityRunner.buildCommand` and `buildHeadlessCommand`
- Update `runners.test.ts` argv assertions for interactive, headless, and read-mode commands
