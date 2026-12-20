---
scope: genba/rebase
summary: Preserve PR title and attach genba:rebase label on rebase escalation
why: Avoid rewriting existing PR titles to WIP synthetic rebase text that leaks into squash merges
date: 2026-12-20
---

- Add optional `preserveTitle`, `labels`, `removeLabels` to `PublishPrSpec` in `packages/forge/src/types.ts` and `packages/cell/src/ports/forge.port.ts`
- Implement label create/attach/remove in `gh.ts` and `glab.ts` with warnings instead of throwing on label failures
- Omit PR/MR title updates when `preserveTitle` is set (keeping `Draft:` prefix handling in `glab.ts`)
- Forward new fields through `packages/cell/src/adapters/forge/forge.ts`
- In `runEscalation`, rebase orders set `preserveTitle: true`, skip `chore(genba): WIP ` prefix, and attach `genba:rebase` label (`1D76DB`)
- Keep `chore(genba): WIP <order.title>` unchanged for non-rebase orders
