---
scope: genba
summary: Add Windows process, shell, and runner adapters
why: Support native Windows daemon, cells, inspection gates, hooks, and headless runners without POSIX-only assumptions
date: 2026-12-17
---

- Updated `packages/host/src/process/spawn.ts` for `win32` (`taskkill /T [/F]` awaitable `signalGroup`, `isRunning(pid)` `isGroupAlive`, PowerShell `Win32_Process` `commandOf`)
- Added `shellCommandOf` in `packages/host/src/process/shell.ts` preferring Git Bash `bash.exe` with `ComSpec` / `cmd.exe /d /s /c` fallback, wired into `station-inspection.ts` and `worktree.ts`
- Updated `headless.ts` to run `.cmd`/`.bat` shims via `cmd.exe /d /s /c` with `windowsVerbatimArguments: true`, `""`/`"^%"` escaping, tree-kill, and `sweepDescendants`
- Guarded `herdr` on `win32` in `doctor-probes.ts` and `herdr.ts`, and skipped `chmodSync` on `win32` in `write-text.ts`, `pid-file.ts`, and `create-db.ts`
