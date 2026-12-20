---
title: Add slot and port-range lease manager for cells and hooks
line: feature
type: feat
priority: high
depends_on: station-locks
---

## Objective

Assign each active Cell a 0-based `slotIndex` and a dynamically probed free port range, and inject `GENBA_SLOT`, `GENBA_PORT_BASE`, and `GENBA_DB_NAME` into agents, inspection checks, and changeover hooks so parallel cells never collide on ports or database names.

## Context

- `packages/line/src/cells.ts`:
  - `cellIdOf(slot)` produces 1-based `cell-1..cell-N`; `slotOf(cellId)` returns `number | null` (`null` for `once-*` cells).
- `packages/line/src/runtime-paths.ts` holds `GENBA_*` env constants (`PORT_ENV`, `CELL_TOKEN_ENV`, `DAEMON_URL_ENV`, `REPO_ROOT_ENV`).
- `packages/factory/src/application/services/cells/supervisor.ts`:
  - Tracks live cells in `cells` map, persists `{ cellId, pid, runner }` to `CELLS_FILE` (`cells.json`), and spawns each cell with `CELL_TOKEN_ENV`, `DAEMON_URL_ENV`, `REPO_ROOT_ENV`.
  - Releases cells in `release(cellId, refund)` only after cell and runner processes are confirmed dead.
- `packages/runners/src/child-env.ts` sets `DEFAULT_PROTECTED_PREFIXES = ['GENBA_']`, stripping all `GENBA_*` variables inherited from the parent env even if listed in `envAllowlist`.
- Child command spawn sites using `runTracked(...)` in `packages/cell/src/runtime/`:
  - `worktree.ts` (`changeover.root`, `changeover.worktree`)
  - `station-inspection.ts` (inspection `exec` commands)
  - `station-operator.ts` (`runAgent`)

## Requirements

- Add env constants in `packages/line/src/runtime-paths.ts`:
  - `SLOT_ENV = 'GENBA_SLOT'`
  - `PORT_BASE_ENV = 'GENBA_PORT_BASE'`
  - `DB_NAME_ENV = 'GENBA_DB_NAME'`
- Add a port-range allocator/prober (e.g. in `packages/factory` or `packages/host`):
  - Default base `10_000` and stride `100` (slot `k` tries `base + k * stride`).
  - Before assigning a port base, verify the block's ports are not currently bound on `127.0.0.1` and not already leased by another active cell; advance to the next free block if occupied.
  - Derive `dbName` deterministically per repo/slot (e.g. `${sanitizedProject}_slot_${slotIndex}`, falling back to `genba_slot_${slotIndex}` if needed).
- In `packages/factory/src/application/services/cells/supervisor.ts`:
  - Assign a 0-based `slotIndex` (`slotOf(cellId)! - 1`) and a leased `{ slotIndex, portBase, dbName }` when spawning a cell.
  - Persist the lease fields in `cells.json` (keeping `savedSchema` backward-compatible with older entries missing lease fields).
  - Inject `GENBA_SLOT`, `GENBA_PORT_BASE`, and `GENBA_DB_NAME` into the spawned cell's env.
  - Release the lease in `release()` after the cell and runner are confirmed dead.
- In `packages/cell/src/runtime/`:
  - Read `GENBA_SLOT`, `GENBA_PORT_BASE`, and `GENBA_DB_NAME` into `JobContext` (for `once-*` local runs when unset, default to `slotIndex = 0` with a probed free port base and matching db name).
  - Add one `resourceEnvOf(job)` helper in `context.ts` returning `{ [SLOT_ENV], [PORT_BASE_ENV], [DB_NAME_ENV] }`.
  - Pass `resourceEnvOf(job)` explicitly via `env:` in `runTracked(...)` at all three spawn sites (`worktree.ts`, `station-inspection.ts`, `station-operator.ts`) because `child-env.ts` strips inherited `GENBA_*` vars.
  - Never include `GENBA_CELL_TOKEN` or `GENBA_DAEMON_URL` in `resourceEnvOf(job)`.

## Verify first

- Check `packages/runners/src/child-env.ts` to confirm explicit `env` entries override `DEFAULT_PROTECTED_PREFIXES` stripping (as `GENBA_OPERATOR_URL` already does in `station-operator.ts`).
- Check `packages/cell/src/runtime/local-run.ts` and `packages/cell/src/runtime/main.ts` to see how `JobContext` is constructed for both daemon-managed cells and `genba run --once`.
- Check `packages/line/src/manifest.ts` to confirm whether project names are already restricted to safe SQL/identifier characters before using them in `GENBA_DB_NAME`.
- Check `packages/factory/src/application/services/cells/supervisor.ts` tests and `packages/cell/src/__tests__/runner-job.test.ts` for existing mocks of `ProcessPort` / `cells.json`.

## Open decisions

- Default port base and stride | default: base `10_000`, stride `100`, not yet configurable in `.genba/config.json`.
- Probing strategy: probe start port only vs probe multiple offsets in block | default: probe start port plus a small set of offsets (or full range if fast on loopback) and advance to next stride on collision.
- Per-cell lease vs per-job lease | default: per-cell lease owned by `supervisor.ts` and released on cell exit/scale-down.

## Out of scope

- Adding port-range config keys to `.genba/config.json` (can be added in a follow-up if repos need custom bases).
- Cross-repo centralized lease registry.
- Changing `GENBA_OPERATOR_URL` / `GENBA_CYCLE_TOKEN` / `GENBA_CELL_TOKEN` handling.

## Done when

- [ ] Two concurrent cells receive distinct `GENBA_SLOT` (`0`, `1`), distinct non-overlapping `GENBA_PORT_BASE` values, and distinct `GENBA_DB_NAME` values
- [ ] If the first candidate port block is already occupied on `127.0.0.1`, the allocator skips it and assigns a free block
- [ ] `changeover.root`, `changeover.worktree`, inspection `exec` commands, and operator agent processes all receive `GENBA_SLOT`, `GENBA_PORT_BASE`, and `GENBA_DB_NAME` explicitly while `GENBA_CELL_TOKEN` and `GENBA_DAEMON_URL` remain stripped
- [ ] `genba run --once` populates valid resource env vars without a running daemon
- [ ] Stopping or crashing a cell releases its lease only after the cell and runner are dead
- [ ] `bun run test`, `bun run lint`, `bun run check-types`, `bun run format:check`, and `bun run nitpick:check` pass
