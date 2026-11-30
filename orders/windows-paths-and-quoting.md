---
title: Normalize Windows paths and shell quoting across host, line, and cell
line: standard
priority: high
plan: windows-support
---

## Objective

Eliminate POSIX-only path assumptions and quoting bugs so `genba` resolves its own compiled binary, validates repo/role paths, and renders station prompts identically on Windows and POSIX.

## Context

- `packages/host/src/process/self.ts` checks `Bun.main.startsWith('/$bunfs/')`. On Windows, compiled Bun binaries mount virtual sources under `B:/~BUN/...` (or `B:\~BUN\...`), so `selfCommand()` returns `[process.execPath, Bun.main]` and breaks spawning `__daemon`, `__cell`, and `operator`.
- `packages/cell/src/runtime/prompt.ts` (`promptFooter`, line 86) interpolates `relative(footer.workspace.path, footer.stationDir)` directly into `${dir}/${spec.file}` without normalizing `\` to `/`, producing mixed separators (`..\foo/report.md`) on Windows.
- `packages/cell/src/runtime/prompt.ts` (`shellQuote`, lines 29-30) uses POSIX single-quoting (`'...'`), which breaks Windows shells and paths containing backslashes, spaces, or drive letters when building `operatorCommandOf`.
- `packages/cell/src/runtime/station-operator.ts` (line 362) passes raw `relative(workspace.path, promptPath)` with native separators into agent prompt text.
- `packages/line/src/manifest.ts` (line 25) and `packages/cell/src/domain/role.ts` (line 33) reject absolute/traversal paths using only `!startsWith('/')` and `split('/')`, missing Windows drive-letter roots (`C:\foo`), UNC roots (`\\server\share`), and backslash traversal (`..\secret`).
- `apps/genba/src/cli/commands/clean.ts` (line 90) splits paths only on `'/'` when checking regenerable segments.

## Requirements

- In `packages/host/src/process/self.ts`, detect compiled Bun entrypoints on both POSIX (`/$bunfs/`) and Windows (`/^[A-Za-z]:[/\\]~BUN[/\\]/i`). Export a pure helper (e.g. `isCompiledEntry(mainPath)`) so it can be unit-tested on any OS.
- Add a small shared path-normalization helper (e.g. `toPosixPath(p)` replacing `\` with `/`) and use it everywhere relative paths are rendered into prompts, markdown, or segment checks:
  - `packages/cell/src/runtime/prompt.ts` (`promptFooter` output paths).
  - `packages/cell/src/runtime/station-operator.ts` (relative `promptPath`).
  - `apps/genba/src/cli/commands/clean.ts` (`isRegenerable`).
- In `packages/cell/src/runtime/prompt.ts`, make `shellQuote(value, platform = process.platform)` platform-aware:
  - Keep POSIX single-quote escaping on non-`win32`.
  - On `win32`, leave plain paths/args unquoted when safe (`^[A-Za-z0-9_./:\\=-]+$`) and double-quote values containing spaces or shell metacharacters (escaping internal `"`).
- In `packages/line/src/manifest.ts` and `packages/cell/src/domain/role.ts`, reject:
  - POSIX root (`/`)
  - Windows drive roots (`/^[A-Za-z]:/`)
  - UNC / backslash roots (`\\`)
  - Parent traversal (`..`) across both `/` and `\` segments.

## Open decisions

- `shellQuote` on Windows uses double-quoting rather than PowerShell backtick escaping because double-quoted arguments work across `cmd.exe`, PowerShell, and Git Bash.

## Out of scope

- Replacing `sh -c`, `ps`, or `-pid` process-group kills (handled in `windows-process-and-shell`).
- Windows CI runner or `.exe` release packaging (handled in `windows-ci-and-packaging`).

## Done when

- [ ] `selfCommand()` recognizes both POSIX `/$bunfs/` and Windows `B:/~BUN/...` compiled Bun paths.
- [ ] `promptFooter` and `station-operator` emit forward-slash relative paths on Windows.
- [ ] `operatorCommandOf` quotes Windows paths with spaces/drive letters using double quotes and preserves POSIX single quotes on Linux/macOS.
- [ ] `manifest.ts` and `role.ts` reject `C:\...`, `\\server\share`, and `a\..\b` traversal paths.
- [ ] Unit tests cover Windows compiled roots, backslash path normalization, Windows/POSIX `shellQuote`, and Windows absolute/traversal path rejection.
- [ ] `bun run ci:verify` passes.
- [ ] `bun run nitpick:check` passes.
