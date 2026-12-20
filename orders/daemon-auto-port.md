---
title: Auto-allocate factory daemon port per repo via runtime addr file
line: standard
type: feat
priority: high
---

## Objective

Auto-allocate a free loopback port for the factory daemon per repo and publish its URL in `<stateDir>/addr`, so multiple repos run daemons concurrently without colliding on port `7072`.

## Context

- `packages/line/src/runtime-paths.ts` defines `DEFAULT_PORT = 7072`, `DAEMON_HOST = '127.0.0.1'`, `CLI_TOKEN_FILE = 'cli-token'`, `PORT_ENV = 'GENBA_PORT'`, and `portOf(value)` (currently falls back to `DEFAULT_PORT`).
- `packages/line/src/state-dir.ts` defines `stateDirOf(repoRoot, env, home)` returning `$XDG_RUNTIME_DIR/genba/<16-hex-digest>` (fallback `~/.local/state/genba/<16-hex-digest>`).
- `packages/factory/src/start.ts`:
  - Calls `portOf(process.env[PORT_ENV])` and binds `Bun.serve({ hostname: '127.0.0.1', port, ... })`.
  - Constructs `createSupervisor({ ..., daemonUrl: daemonUrlOf(port) })` before `Bun.serve()`.
  - Writes `join(stateDir, CLI_TOKEN_FILE)` with mode `0o600` after `supervisor.recover()` and removes it on shutdown.
- `apps/genba/src/cli/daemon-link.ts`:
  - `findDaemon(deps)` reads `CLI_TOKEN_FILE` from `stateDirOf(root)` and calls `daemonUrlOf(deps.port)` unconditionally.
  - `ensureDaemon(deps)` spawns `__daemon` and polls `findDaemon(deps)` until healthy.
- `apps/genba/src/cli/main.ts` line 366 sets `port: portOf(process.env[PORT_ENV])` on `CliDeps`.

## Requirements

- Add `ADDR_FILE = 'addr'` in `packages/line/src/runtime-paths.ts`.
- Keep explicit `GENBA_PORT` supported for overrides and tests.
- When `GENBA_PORT` is unset:
  - `startFactory` binds `Bun.serve` on `127.0.0.1` with port `0` so the OS assigns a free port.
  - After binding, use `server.port` as the real daemon port for `daemonUrl`, logs, and `supervisor`.
  - Write `daemonUrlOf(server.port)` to `join(stateDir, ADDR_FILE)` with mode `0o600` alongside `CLI_TOKEN_FILE` (after `supervisor.recover()` completes).
  - Remove `ADDR_FILE` on clean shutdown alongside `CLI_TOKEN_FILE`.
  - Ensure `createSupervisor` receives the real bound `daemonUrl` (either construct it after `Bun.serve()` or resolve the URL lazily).
- In `apps/genba/src/cli/daemon-link.ts`:
  - When `GENBA_PORT` is explicitly set (i.e. `deps.port !== null`), connect to `daemonUrlOf(deps.port)` as today.
  - When `deps.port` is `null`, read `join(stateDirOf(root), ADDR_FILE)` and trim it. If missing or malformed, return `null` from `findDaemon`.
  - If connecting to the URL in `addr` throws `ApiUnreachableError`, treat it as stale and return `null` so `ensureDaemon` starts a fresh daemon and overwrites `addr`.
  - If `health.repoRoot !== root`, keep throwing `PortConflictError`.
- Keep `createApp(..., { port })` / host-header checks working with the actual bound port when `port` is auto-allocated.

## Verify first

- Check all callers of `portOf`, `DEFAULT_PORT`, and `deps.port` across `apps/` and `packages/` (especially `apps/genba/src/cli/commands/` and `apps/genba/src/cli/services/doctor-probes.ts`) to confirm none assume `deps.port` is always a `number`.
- Check `packages/factory/src/app.ts` and `packages/factory/src/adapters/hono/` to confirm how `port` is used for Host/Origin validation when `port` is `0` vs `server.port`.
- Check `apps/genba/src/__tests__/e2e.test.ts` and `apps/genba/src/__tests__/*.test.ts` fixtures that pass `port: 7072` or `GENBA_PORT`.

## Open decisions

- `addr` file format: full URL (`http://127.0.0.1:<port>`) vs bare port number | default: full URL from `daemonUrlOf(server.port)`.
- Whether to keep `DEFAULT_PORT = 7072` exported for backward compatibility | default: keep `DEFAULT_PORT` only if external/test code still imports it, otherwise drop unused references.

## Out of scope

- Changing `CLI_TOKEN_FILE` format or auth behavior.
- Adding slot/port-range leasing for cells (separate order: `cell-resource-leases`).
- Adding station locks in `line.yml` (separate order: `station-locks`).

## Done when

- [ ] Starting two daemons in two different repos with `GENBA_PORT` unset binds distinct ports and writes each repo's URL to `<stateDir>/addr` with mode `0o600`
- [ ] `genba` CLI discovers the running daemon via `<stateDir>/addr` without `GENBA_PORT` set
- [ ] A stale `<stateDir>/addr` pointing at a closed port does not block `ensureDaemon` from starting a new daemon and rewriting `addr`
- [ ] Explicit `GENBA_PORT=<n>` still forces port `<n>` for both daemon and CLI
- [ ] Clean daemon shutdown removes `<stateDir>/addr`
- [ ] `bun run test`, `bun run lint`, `bun run check-types`, `bun run format:check`, and `bun run nitpick:check` pass
