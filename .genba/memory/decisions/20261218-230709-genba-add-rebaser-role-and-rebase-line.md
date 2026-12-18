---
scope: genba/cell
summary: Add rebaser role, rebase line, and Cell rebase runtime support
why: Enable automated PR branch rebasing with commit preservation and lease-safe force push
date: 2026-12-18
tags: [cell, line, genba, rebase]
---

- Make `deliver.commit` optional in `packages/line/src/line.ts` and add `rebaser` to `DEFAULT_OPERATORS`.
- Add `guards.preserveCommits` in `role.ts` and `guard-validator.ts` to reject in-progress rebases or dirty worktrees.
- Add built-in `rebaser` role and `rebase` template line (`rebaser -> quality-gate -> deliver` with `to: branch`).
- Support `branch`, `skipOrderRemoval`, `herdr`, and `replacesSha` on `CellDeps` and skip checkpointing when `preserveCommits` is true.
