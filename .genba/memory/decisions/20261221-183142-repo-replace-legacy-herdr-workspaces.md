---
scope: repo
summary: Replace legacy herdr-workspaces with hc terminal cleanup
why: "Legacy herdr CLI was removed in PR #163, leaving logs terminals uncleaned on Cell/daemon stop"
date: 2026-12-21
sources:
  - packages/host/src/herdr-workspaces.ts
  - packages/host/src/ports/workspace.port.ts
  - packages/factory/src/start.ts
  - apps/genba/src/standalone/main.ts
  - packages/factory/src/application/services/cells/cell-homes.ts
tags: [herdr-core, cleanup, workspaces]
---

- `createHerdrWorkspaces` now calls `hc ls --all --json --label genba=true --label genba_workspace=<label>` instead of legacy `herdr workspace` commands
  - `hc ls --all --json` omits per-terminal `labels`, so repeatable `--label` flags filter server-side matching `herdr-core.ts`
  - Workspace label sanitized identically to `herdr-core.ts` (max 64 chars, allowed label chars)
- Live matching terminals receive `hc kill <address>` then `hc rm <address>`; already-finished terminals only receive `hc rm <address>`
- All `hc` calls are best-effort so missing `hc`, non-zero exit, invalid JSON, or per-terminal failure never blocks shutdown
- Dropped `WorkspacePort.ensure`, `herdr-workspaces.json` bookkeeping, and `herdr.lock` wiring from `packages/factory/src/start.ts` and `apps/genba/src/standalone/main.ts`
- Updated `cell-homes.ts` comment to reference `hc` instead of legacy `herdr`
