---
scope: genba/cli
summary: Add local-only mode and run overrides to genba run --once
why: Eval and comparison of orders need a full run without push, PR or Andon issue, with runs kept side by side
date: 2026-12-05
sources:
  - docs/lines-and-roles.md
  - packages/cell/src/runtime/station-deliver.ts
tags: [cli, cell, eval]
---

- `genba run <order.md> --once` takes `--no-deliver`, `--slug`, `--line` and `--base`; without `--once` they are refused
- `--no-deliver` runs the full line, skips push, PR/MR and Andon issue on delivery and escalation, keeps `genba/<slug>`
- `--slug` isolates lock, branch and worktree; `--line` overrides the order line; `--base` starts the worktree from a ref or commit
- Unknown `--base`, unknown `--line` file and invalid `--slug` fail before any branch, worktree or lock
- Worktree removed on local delivery, kept on local escalation and on interrupt
- `.genba-local/runs/<orderId>/diff.patch` holds `git diff baseSha headSha`, redacted
- `.genba-local/runs/<orderId>/metrics.json` holds slug, line, shas, branch, status, durationMs, diff stat and per-station records, redacted
- Local artifacts are written only for `--no-deliver` runs; default delivery output is unchanged
- Git port gained `mergeBaseOf`, `patchBetween` and `statBetween`; `deliver` and `baseRef` are optional Cell deps
- `--no-deliver` runs have no `prNumber`, so `genba dream` skips them without a change
