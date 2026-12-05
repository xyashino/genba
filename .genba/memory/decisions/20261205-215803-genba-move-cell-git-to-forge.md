---
scope: genba/cell
summary: Move cell git operations onto @repo/forge/git
why: One git client, since cell's copy duplicated packages/forge; gh/glab and forge markers stay in cell for now
date: 2026-12-05
---

- `packages/cell` depends on `@repo/forge` and builds its git port with `createGitClient` from `@repo/forge/git`
  - `runtime/deps.ts` and `probes.ts` wire it with the host process and fs ports; `probes.ts` keeps `createGitAdapter(process)` for `apps/genba`
- Removed `packages/cell/src/adapters/git/` and its adapter test; `apps/genba` tests import `@repo/cell/probes`
- Narrowed from the order: `gh`, `glab`, router, cli and detect stay in `packages/cell`; forge markers and `genba:*` markers are not unified yet
- `packages/forge` unchanged; `packages/factory`, `packages/line`, `apps/hub`, `apps/web` stay free of `@repo/forge`
- `docs/architecture.md` and `docs/boundaries.md` list `packages/forge` and its dependency edges
- Kept the cell git cases forge does not cover: secrets kept after a later commit or a merge, origin-only parent stacking, fetch failure (`__tests__/git-wiring.test.ts`)
