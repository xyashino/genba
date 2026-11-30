---
scope: genba
summary: Add Windows process, shell, and runner adapters
why: Process-group signals, ps, sh -c and POSIX-only herdr blocked genba from running natively on Windows
---

- `createProcessAdapter` on `win32`: `signalGroup` runs `taskkill /PID <pid> /T` (`/F` for SIGKILL), `isGroupAlive` checks the positive pid, `commandOf` reads `Win32_Process` through PowerShell
- `shellCommandOf` in `@repo/host/process/shell`: `sh -c` on POSIX; on Windows Git Bash (PATH, skipping WSL bash, then Git install dirs), else `ComSpec /d /s /c`
- Inspection checks and changeover hooks run through `shellCommandOf`
- `spawnTargetOf` runs `.cmd`/`.bat` shims through `cmd.exe /d /s /c` with a verbatim line; args are caret-escaped twice for quotes and metacharacters
- `spawnTargetOf` throws before spawn when `"%"`, a carriage return or a line feed appears in a shim arg or path: cmd.exe expands `%NAME%` and ends the command at a line break
- `createHeadlessRunner` on `win32`: `stop` runs `taskkill /T` (SIGTERM), waits 5 s, then `taskkill /T /F` (SIGKILL); an exited leader is not signalled, since its pid may be reused
- While the leader lives, `processTable` (PowerShell `Win32_Process`) is sampled every 1 s and descendants are recorded with their parent pid
- After the leader exits, a recorded descendant gets `taskkill /T /F` only if its parent pid still matches in a fresh table, since pids get reused
  - A second fresh table then confirms that no recorded descendant still holds its parent pid
- `signalGroup` is async and resolves true only when `taskkill` exits 0; POSIX resolves false when `process.kill` throws
- Limit: a descendant that starts and exits between two samples is never seen; POSIX `stop` still sweeps the whole group
- `abort` returns false when the leader survives both signals, a descendant survives the sweep, or the process table is unreadable
  - The run stays registered; a later `abort` completes the stop
- `herdr: true` on `win32` fails `doctor` and pane runs with `HERDR_WINDOWS_MESSAGE`; `init` already writes `herdr: false`
- `chmodSync` skipped on `win32` in `write-text`, `pid-file` and `create-db`
- `ComSpec` added to `globalPassThroughEnv` in `turbo.json`
- Not covered: `shellCommandOf`'s cmd.exe fallback is not verbatim, so commands with `"` break; `run` and `spawnDetached` do not resolve `.cmd` shims
- Not run on native Windows: all checks ran on Linux
