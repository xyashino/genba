---
scope: genba
summary: Auto-allocate factory daemon port per repo via runtime addr file
why: Concurrent repos collided on fixed default port 7072
date: 2026-12-20
sources:
  - packages/line/src/runtime-paths.ts
  - packages/factory/src/start.ts
  - apps/genba/src/cli/daemon-link.ts
---

- Added `ADDR_FILE = 'addr'` and dropped unused `DEFAULT_PORT` in `packages/line/src/runtime-paths.ts`.
- Changed `portOf(undefined)` to return `null`; explicit `GENBA_PORT` still overrides and validates `1..65535`.
- `startFactory` binds port `0` when `GENBA_PORT` is unset, then constructs `supervisor` and `app` with bound `server.port`.
  - Writes `CLI_TOKEN_FILE` then `ADDR_FILE` (mode `0o600`) after `supervisor.recover()`; removes both on clean shutdown.
- `findDaemon` reads `<stateDir>/addr` when `deps.port` is `null`; treats missing, malformed, or unreachable `addr` as `null`.
  - Keeps throwing `PortConflictError` when `health.repoRoot !== root`.
- Added `url` to `DaemonLink` so `genba start` prints the real bound port.
