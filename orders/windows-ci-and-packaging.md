---
title: Add Windows CI verification, test harness compatibility, and binary packaging
line: standard
priority: medium
plan: windows-support
depends_on: windows-process-and-shell
---

## Objective

Run `genba`'s test and build suite on `windows-latest` in CI, make test stubs cross-platform, and support compiling and installing `genba.exe` on Windows.

## Context

- `.github/workflows/pr-ci.yml` currently runs only on `ubuntu-latest`, so Windows regressions are never caught.
- Test helpers in `packages/cell/src/__tests__/support/stub-bin.ts` (`#!/bin/sh` + `chmodSync`) and `packages/cell/src/__tests__/support/fake-herdr.ts` (`spawn('sh', ['-c', ...])`) assume POSIX executables and fail on native Windows.
- `packages/cell/src/__tests__/headless-runner.test.ts`, `packages/host/src/__tests__/temp-root.test.ts`, and `apps/genba/src/__tests__/e2e.test.ts` rely on POSIX signals (`SIGTERM`/`SIGKILL` semantics) that behave differently on Windows.
- `apps/genba/package.json` builds `dist/genba` without `.exe` handling on Windows, `scripts/install.mjs` assumes `~/.local/bin/genba`, and `scripts/install-release.sh` is POSIX-only.

## Requirements

- Make test support utilities cross-platform:
  - In `packages/cell/src/__tests__/support/stub-bin.ts`, emit a `.cmd` wrapper (`@echo off\r\n"<execPath>" "<source>" <binary> %*`) on `win32` and `#!/bin/sh` on POSIX.
  - Skip or adapt POSIX-only `herdr` / `SIGTERM`-trap test cases cleanly on `win32` with explicit platform guards where Windows has no equivalent signal behavior, while keeping core Cell, Factory, Forge, Guard, and E2E tests running on Windows.
- Update `.github/workflows/pr-ci.yml`:
  - Add a `verify-windows` job (`runs-on: windows-latest`) running `bun install --frozen-lockfile` and `bun run turbo run lint check-types test build --ui=stream` (and `bun run build:genba`).
  - Keep `nitpick:check` on `ubuntu-latest`.
- Update build and install scripts for Windows:
  - In `scripts/install.mjs`, resolve the compiled binary as `genba.exe` on `win32` and install to `%LOCALAPPDATA%\genba\bin\genba.exe` (or `GENBA_INSTALL_DIR` when set), printing a `PATH` hint if needed.
  - Add `scripts/install-release.ps1` mirroring `scripts/install-release.sh` (downloads `windows-x64` binary, verifies `SHA256SUMS`, installs to `%LOCALAPPDATA%\genba\bin\genba.exe`).
- Update `README.md` to document native Windows support (headless mode, Git for Windows / Git Bash requirement for POSIX `lines/*.yml` hooks, `herdr` POSIX-only).

## Open decisions

- Install location on Windows: `%LOCALAPPDATA%\genba\bin\genba.exe` (standard per-user Windows CLI path without admin privileges), overridable via `GENBA_INSTALL_DIR`.

## Out of scope

- Publishing GitHub Releases via `release.yml` (tracked separately in `issues/release-binaries-not-published.md`).
- Code-signing the Windows `.exe` binary.

## Done when

- [ ] `stub-bin.ts` generates working `.cmd` shims on `win32` and `#!/bin/sh` scripts on POSIX.
- [ ] Full `test` and `build` suites pass on both `ubuntu-latest` and `windows-latest` in `.github/workflows/pr-ci.yml`.
- [ ] `scripts/install.mjs` installs `genba.exe` cleanly on Windows.
- [ ] `scripts/install-release.ps1` exists and verifies SHA256 checksums before installing.
- [ ] `README.md` documents Windows installation and limitations (`herdr` POSIX-only).
- [ ] `bun run ci:verify` passes.
- [ ] `bun run nitpick:check` passes.
