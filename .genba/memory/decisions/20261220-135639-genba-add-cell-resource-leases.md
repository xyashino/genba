---
scope: genba
date: 2026-12-20
summary: Add slot and port-range resource leases for cells and hooks
why: Prevent parallel cells from colliding on ports or database names across agents, inspection checks, and changeover hooks
tags: [line, host, factory, cell]
---

- Added `SLOT_ENV`, `PORT_BASE_ENV`, `DB_NAME_ENV`, and `dbNameOf(project, slotIndex)` to `packages/line/src/runtime-paths.ts`
- Added loopback TCP port-range lease allocator in `packages/host/src/process/port-lease.ts` with default base `10_000`, stride `100`, and overlap/bind checks
- Updated `supervisor.ts` and `start.ts` to lease per-cell `{ slotIndex, portBase, dbName }`, persist optional lease fields in `cells.json`, inject env vars on spawn, and release only after cell and runner exit
- Added `CellResources` and `resourceEnvOf(job)` to `packages/cell/src/runtime/context.ts`, parsed env in `main.ts`, and added slot `0` fallback for `once-*` runs in `loop.ts`
- Passed `resourceEnvOf(job)` explicitly via `env` at all three `runTracked(...)` sites (`worktree.ts`, `station-inspection.ts`, `station-operator.ts`) so `child-env.ts` keeps `GENBA_CELL_TOKEN` and `GENBA_DAEMON_URL` stripped
