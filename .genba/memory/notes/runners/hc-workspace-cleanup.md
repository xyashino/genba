---
title: herdr-core workspace terminal cleanup
summary: hc ls --all --json omits labels so workspace cleanup filters server-side with repeatable --label flags
paths:
  - packages/host/src/herdr-workspaces.ts
  - packages/host/src/ports/workspace.port.ts
  - packages/host/src/__tests__/herdr-workspaces.test.ts
  - packages/factory/src/start.ts
  - packages/factory/src/application/services/cells/cell-homes.ts
  - apps/genba/src/standalone/main.ts
sources:
  - packages/host/src/herdr-workspaces.ts
  - packages/host/src/ports/workspace.port.ts
  - packages/factory/src/start.ts
  - apps/genba/src/standalone/main.ts
  - packages/factory/src/application/services/cells/cell-homes.ts
  - .genba/memory/decisions/20261221-183142-repo-replace-legacy-herdr-workspaces.md
verifiedAt: 605d49f
---

# herdr-core workspace terminal cleanup

`createHerdrWorkspaces` (`packages/host/src/herdr-workspaces.ts`) cleans up `hc` terminals on Cell and daemon shutdown via `WorkspacePort.remove(label)`:

- `hc ls --all --json` omits per-terminal `labels` in output, so cleanup passes repeatable `--label` flags (`--label genba=true --label genba_workspace=<workspace>`) to filter server-side.
- Workspace label sanitization must match `packages/runners/src/herdr-core.ts` (replace disallowed chars outside `[A-Za-z0-9._:/-]+` with `-`, collapse `-`, trim leading/trailing `-`, max 64 chars).
- Terminals with `state !== 'finished'` get `hc kill <address>` then `hc rm <address>`; finished terminals only get `hc rm <address>`.
- All `hc` calls are best-effort: missing `hc`, non-zero exit, invalid JSON, or per-terminal failure never blocks shutdown.
- `WorkspacePort.ensure`, `herdr-workspaces.json`, and `herdr.lock` are removed; callers pass `{ process, repoRoot }` only.
