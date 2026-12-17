---
scope: ci
summary: Add Windows CI job, test guards, and installer scripts
why: Verify tests and binary builds on windows-latest and package genba.exe for Windows users
date: 2026-12-17
---

- Updated `packages/cell/src/__tests__/support/stub-bin.ts` to emit `.cmd` wrappers on `win32` without `chmodSync`
- Guarded POSIX-only `SIGTERM`/`SIGINT`, `temp-root`, and `herdr` tests with `win32` skips in `headless-runner.test.ts`, `temp-root.test.ts`, and `e2e.test.ts`
- Added `verify-windows` (`windows-latest`) job to `.github/workflows/pr-ci.yml`
- Added `GENBA_INSTALL_DIR` support to `scripts/install.mjs`, added `scripts/install-release.ps1` with `SHA256SUMS` verification, and documented Windows support in `README.md`
