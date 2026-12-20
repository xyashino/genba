---
scope: ci
summary: Add GitHub Releases workflow for cross-platform binaries
why: Publish checksummed genba binaries on v* tags matching scripts/install-release.sh
date: 2026-12-20
tags: [ci, release, bun]
---

- Added `.github/workflows/release.yml` triggered on `v*` tags and dry-run `workflow_dispatch`.
- Compiled five targets with Bun 1.4.4 (`linux-x64`, `linux-arm64`, `darwin-arm64`, `darwin-x64`, `windows-x64.exe`).
- Defined `GENBA_SOURCE_DIR=""` in release builds so `genba doctor` does not warn about a CI runner path.
- Added native `--help` smoke checks for `linux-x64`, `linux-arm64`, and `darwin-arm64`.
- Generated and verified `SHA256SUMS` using two-space `sha256sum` format and published via `gh release create`.
- Added `Darwin-x86_64` -> `darwin-x64` support to `scripts/install-release.sh`.
- Documented the one-line release install command in `README.md`.
