---
scope: genba
summary: Add PR info lookup and git rebase primitives
why: Allow Genba to inspect open PR branches, conflict state, and rebase safely
date: 2026-12-18
tags: [forge, cell, git, pr-rebase]
---

- Extend `RemoteForgeClient` and `ForgePort` with `getPrInfo` returning branch, head SHA, state, URL, and `mergeable` (`mergeable`, `conflicting`, `unknown`).
- Implement `getPrInfo` in `gh`, `glab`, and `createForgeRouter`, mapping GitHub `UNKNOWN` and GitLab `checking`/`unchecked`/`cannot_be_merged_recheck` to `unknown`.
- Extend `GitClient`, `createGitClient`, and `GitPort` with `fetch`, `rebase`, `rebaseAbort`, `isRebaseInProgress`, and `aheadBehind`.
