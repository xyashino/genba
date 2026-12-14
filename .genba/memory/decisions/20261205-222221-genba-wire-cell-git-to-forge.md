---
scope: genba/cell
summary: Route cell git operations through @repo/forge/git
why: One git client in packages/forge; cell keeps its gh/glab adapters and genba markers until they unify
date: 2026-12-05
---

- Removed `packages/cell/src/adapters/git/`; git runs through `createGitClient` from `@repo/forge/git`
  - `runtime/deps.ts` wires `createGitClient(processes, createNodeFs())`
  - `probes.ts` keeps `createGitAdapter` for `apps/genba` tests and `packages/cell` tests
- `packages/cell` depends on `@repo/forge`; `packages/forge` and `packages/cell/src/adapters/forge/` are unchanged
- Cell git test keeps stacking, origin fetch failure, secrets kept in history, origin URL, untracked file survival and half-deleted worktree removal; forge tests cover the rest
- `docs/architecture.md` and `docs/boundaries.md` list `packages/forge`
- `packages/factory`, `packages/line`, `apps/hub` and `apps/web` must not depend on `@repo/forge`
- Markers stay split (`genba:*` in cell, `forge:*` in forge) until a follow-up order makes them configurable
