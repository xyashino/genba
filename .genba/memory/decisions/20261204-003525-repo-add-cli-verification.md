---
scope: repo
summary: Add opt-in live check for installed agent and forge CLIs
why: Fake claude and gh binaries hid whether real CLIs accept our flags and emit the output the parsers read
date: 2026-12-04
sources:
  - docs/cli-verification.md
  - packages/cell/scripts/verify-cli.ts
  - packages/cell/src/adapters/runners/claude.ts
  - packages/cell/src/adapters/runners/antigravity.ts
---

- `bun run verify:cli` checks each installed runner's argv against its own `--help` and runs read-only `gh` list calls; no model calls
- `bun run verify:cli --live` runs each installed runner through `genba run --once` in a throwaway repo; spends model tokens
- Not part of `bun run test` or `ci:verify`; the live run needs `genba` on PATH
- Script lives in `packages/cell/scripts/` so cell `check-types` and `lint` cover it; `GENBA_BIN` and `VERIFY_MODEL` are declared in turbo.json
- Live pass: claude 2.1.336 and agy 1.5.23 delivered, with session id and usage parsed from real headless output
- Live fails on non-zero genba exit, no delivered outcome, or missing usage or session id
- Probe repo gets a local bare origin; without it deliver fails and the order escalates with exit 1
- cursor-agent 2026.11.22 failed live: not logged in (`Authentication required`); its output schema stays unprobed
- codex, opencode, copilot and glab are not installed; their status is recorded as unverified
- No argv or parser change needed for the verified runners
- Claude read mode wrote a file despite `--disallowedTools` for file-edit tools; left to `fix-runner-read-modes`
- Claude read-mode heredoc guidance and `genba operator done` are unverified; interactive launch is unverified for all runners
- Parser tests use sanitized real claude and agy output; the gh test uses the real running-check shape
