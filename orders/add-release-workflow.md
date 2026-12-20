---
title: Add GitHub Releases workflow to build and publish cross-platform genba binaries
line: standard
type: ci
priority: high
---

## Objective

Add a `.github/workflows/release.yml` workflow triggered on `v*` tags that compiles cross-platform `genba` binaries with Bun, generates `SHA256SUMS`, and publishes them as GitHub Release assets matching `scripts/install-release.sh`.

## Context

- `scripts/install-release.sh` already exists and downloads `genba-<target>` and `SHA256SUMS` from `https://github.com/xyashino/genba/releases` (`latest/download` or `download/$GENBA_VERSION`).
- `scripts/install-release.sh` currently handles `linux-x64`, `linux-arm64`, and `darwin-arm64`, and verifies lines matching `<sha256>  genba-<target>` in `SHA256SUMS`.
- `.github/workflows/pr-ci.yml` uses `oven-sh/setup-bun` pinned to `bun-version: 1.4.4` and SHA-pinned GitHub Actions.
- `apps/genba/package.json` compiles the single binary with `bun build --compile --define GENBA_BUILD_COMMIT=... --define GENBA_SOURCE_DIR=... src/bin.ts --outfile dist/genba`.
- `README.md` currently documents only source-checkout installation (`bun install && bun run build && node scripts/install.mjs`).

## Verify first

- Check Bun 1.4.4 `--target` values supported by `bun build --compile` (`bun-linux-x64`, `bun-linux-arm64`, `bun-darwin-arm64`, `bun-darwin-x64`, `bun-windows-x64`).
- Check whether `GENBA_BUILD_COMMIT` and `GENBA_SOURCE_DIR` behave correctly when cross-compiling in CI (omit or clear `GENBA_SOURCE_DIR` in release binaries so `genba doctor` does not warn about a CI runner path).
- Check `scripts/install-release.sh` line endings and executable bit.

## Requirements

- Create `.github/workflows/release.yml`:
  - Trigger on push of tags matching `v*` (and `workflow_dispatch` for manual dry runs without publishing or creating a draft release).
  - Use `permissions: contents: write` on the publish job only; `contents: read` on build jobs.
  - Pin all actions by commit SHA and use `bun-version: 1.4.4` matching `.github/workflows/pr-ci.yml`.
  - Build matrix producing:
    - `genba-linux-x64`
    - `genba-linux-arm64`
    - `genba-darwin-arm64`
    - `genba-darwin-x64`
    - `genba-windows-x64.exe`
  - Run a smoke check on native Linux/macOS targets (e.g. `--help`).
  - Generate `SHA256SUMS` covering every release binary with two-space `sha256sum` format (`<hash>  <filename>`) matching `scripts/install-release.sh`'s `awk '$2 == bin'` check.
  - Upload all binaries and `SHA256SUMS` to the GitHub Release (and include `scripts/install-release.sh` or keep it referenced from `main`).
- Update `scripts/install-release.sh` to also support `Darwin-x86_64` -> `darwin-x64`.
- Update `README.md` with the one-line release install command (`curl -fsSL ... | sh`) alongside the existing source-checkout instructions.

## Out of scope

- Homebrew tap formula or npm package wrapper.
- Windows PowerShell installer script.
- Switching `genba update` from source-checkout pull to downloading release binaries.

## Done when

- `.github/workflows/release.yml` passes YAML/action checks and builds all target binaries plus `SHA256SUMS` matching `scripts/install-release.sh`.
- Release builds do not embed a CI checkout path in `GENBA_SOURCE_DIR`.
- `scripts/install-release.sh` supports `linux-x64`, `linux-arm64`, `darwin-arm64`, and `darwin-x64`.
- `README.md` documents the release install command.
- `bun run format:check`, `bun run lint`, `bun run check-types`, and `bun run test` pass.
