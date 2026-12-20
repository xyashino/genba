---
scope: genba
summary: Keep stacked PRs delivered until merged into baseBranch
why: Stacked PRs merged into parent branches falsely turned merged on sync
date: 2026-12-20
sources:
  - apps/genba/src/cli/commands/sync.ts
  - apps/genba/src/__tests__/sync.test.ts
tags: [sync, stacked-pr]
---

- `genba sync` calls `forge.getPrInfo` instead of `forge.getPrStatus`
- Compares `info.baseBranch` against `manifest.git.baseBranch`
  - Merged into non-base branch stays `delivered`, not sent to `POST /orders/sync-prs`
  - Reported in `SyncReport.stacked` (`{ slug, baseBranch }[]`) in JSON output
  - Plain text appends `N stacked` count and `<slug>: merged into <target> (not <base>)`
- Merged into `baseBranch` and `closed` PRs transition unchanged
- `packages/forge` `getPrInfo` already parses `baseBranch` for gh and glab
