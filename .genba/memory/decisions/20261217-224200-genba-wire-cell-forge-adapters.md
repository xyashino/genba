---
scope: genba
summary: Make forge markers configurable and wire cell onto @repo/forge
why: Remove duplicated gh/glab adapters in cell while keeping genba:* markers on open PRs and andon issues
date: 2026-12-17
tags: [forge, cell, markers, refactor]
---

- Add `markers: { prefix, issueLabel }` option to `createForge()` in `@repo/forge` (defaulting to `forge` and `issue`)
  - Parameterize `<!-- prefix:start -->`, `<!-- prefix:end -->`, `<!-- prefix:title: ... -->`, `<!-- prefix:issueLabel:key -->`, and broken-marker warning
- Rewire `packages/cell` PR/MR and andon adapters onto `@repo/forge` via `adapters/forge/forge.ts` with `markers: { prefix: 'genba', issueLabel: 'andon' }`
  - Keep `Body.fit`, `secret-guard`, `genba:andon` label, and `andon issue not updated:` warning prefix in `packages/cell`
  - Re-export `ForgeError` from `@repo/forge/types` in `ports/forge.port.ts`
  - Delete duplicated `cli.ts`, `detect.ts`, `gh.ts`, `glab.ts`, `router.ts` from `packages/cell/src/adapters/forge/`
- Update architecture, boundaries, and forge-delivery knowledge docs
