---
title: Add Windows process, shell, and runner adapters
line: standard
priority: high
plan: windows-support
depends_on: windows-paths-and-quoting
---

## Objective

Replace POSIX-only process-group signaling, `ps` inspection, `sh -c` command execution, and `herdr` assumptions with cross-platform adapters so `genba` daemon, Cells, inspection gates, changeover hooks, and headless runners work natively on Windows.

## Context

- `packages/host/src/process/spawn.ts`:
  - `signalGroup(pid, signal)` calls `process.kill(-pid, signal)` (negative PIDs throw on Windows).
  - `isGroupAlive(pid)` calls `isRunning(-pid)` (fails on Windows).
  - `commandOf(pid)` runs `ps -ww -o command= -p <pid>`, which does not exist on native Windows.
- `packages/cell/src/runtime/station-inspection.ts` (line 32) and `packages/cell/src/runtime/worktree.ts` (line 26) hardcode `{ command: 'sh', args: ['-c', command] }` for inspection checks and changeover hooks.
- `packages/cell/src/adapters/runners/headless.ts` (lines 43-71) only signals the leader `pid` on `win32`, leaving spawned child processes alive on abort/timeout while the leader runs. Children left behind after the leader exits are not killed on `win32` (POSIX still sweeps the group); see Done when.
- On Windows, npm-installed AI CLIs (`claude`, `codex`, etc.) are often `.cmd`/`.bat` shims; `spawn(command, args)` without resolving the executable path or invoking via `cmd.exe` fails with `ENOENT`/`EINVAL`.
- `packages/cell/src/adapters/runners/herdr.ts` writes `#!/bin/bash` scripts, calls `chmodSync(..., 0o700)`, and invokes `bash`; `herdr` is POSIX-only.
- `packages/sqlite-kit/src/create-db.ts`, `packages/host/src/fs/write-text.ts`, and `packages/host/src/fs/pid-file.ts` call `chmodSync`, which is a no-op or throws on some Windows filesystems if unchecked.

## Requirements

- In `packages/host/src/process/spawn.ts`:
  - On `win32`, implement `signalGroup(pid, signal)` using `taskkill /PID <pid> /T` (adding `/F` for `SIGKILL`) so the full process tree terminates.
  - On `win32`, implement `isGroupAlive(pid)` via `isRunning(pid)`.
  - On `win32`, implement `commandOf(pid)` using PowerShell `Get-CimInstance Win32_Process -Filter "ProcessId=<pid>"` (returning `null` on failure/not found).
  - Keep existing POSIX behavior unchanged on non-`win32`.
- Add a cross-platform shell command helper in `packages/host` (or `packages/cell/src/adapters/process/`) and use it in `station-inspection.ts` and `worktree.ts` instead of hardcoded `sh -c`:
  - On POSIX: `{ command: 'sh', args: ['-c', command] }`.
  - On `win32`: prefer Git Bash (`bash.exe` on `PATH` or standard Git for Windows install path) with `['-c', command]` so existing `.genba/lines/*.yml` commands work; fall back to `{ command: process.env.ComSpec ?? 'cmd.exe', args: ['/d', '/s', '/c', command] }`.
- In `packages/cell/src/adapters/runners/headless.ts`:
  - On `win32`, resolve `.cmd`/`.bat` runner commands cleanly (e.g., via `Bun.which` + `cmd.exe /d /s /c` when the resolved binary ends in `.cmd`/`.bat`) and terminate the process tree on `stop()` using `taskkill /PID <pid> /T /F` after graceful timeout.
- Guard `herdr` on Windows:
  - In `apps/genba/src/cli/commands/init.ts`, default `herdr` to `false` on `win32`.
  - In `apps/genba/src/cli/commands/doctor.ts` and `packages/cell/src/adapters/runners/herdr.ts`, report a clear, actionable error if `herdr: true` is configured on `win32` (pointing to headless mode).
- Guard `chmodSync` calls in `packages/host/src/fs/write-text.ts`, `packages/host/src/fs/pid-file.ts`, and `packages/sqlite-kit/src/create-db.ts` so `win32` skips POSIX mode bits cleanly.

## Open decisions

- Shell preference on Windows: Git Bash first, `cmd.exe` fallback, because Git for Windows is already a hard prerequisite for `genba` (git worktrees) and Git Bash preserves POSIX `exec:` scripts in `.genba/lines/*.yml`.

## Out of scope

- Porting `herdr` itself to Windows.
- GitHub Actions `windows-latest` CI workflow and `.exe` release packaging (handled in `windows-ci-and-packaging`).

## Done when

- [ ] `packages/host/src/process/spawn.ts` handles `signalGroup`, `isGroupAlive`, and `commandOf` on `win32` without calling `process.kill(-pid)` or `ps`.
- [ ] `station-inspection.ts` and `worktree.ts` resolve the shell cross-platform instead of hardcoding `sh -c`.
- [ ] `headless.ts` handles `.cmd`/`.bat` runner binaries and terminates the leader's process tree on `win32` while the leader is alive. Processes left behind after the leader exits are a documented limit, not killed on `win32`.
- [ ] `herdr: true` on `win32` fails with a clear message in `doctor` and runner startup; `init` defaults `herdr: false` on `win32`.
- [ ] `chmodSync` is skipped on `win32` in host fs and sqlite helpers.
- [ ] Unit tests verify Windows branches for shell resolution, process signaling/inspection helpers, `.cmd` runner invocation, and `herdr` Windows guard.
- [ ] `bun run ci:verify` passes.
- [ ] `bun run nitpick:check` passes.
