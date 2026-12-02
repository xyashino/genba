---
scope: genba
summary: Add genba update to rebuild and replace the installed binary
why: Updating Genba meant running bun build and install.mjs by hand, then restarting the daemon
---

- `genba update [--repo <path>] [--force] [--no-restart]` runs `git pull --ff-only`, `bun install --frozen-lockfile`, `bun run build`, then replaces the binary
- The binary is replaced by a staged copy `<target>.new`, chmod 0755 and rename, so a failed build never touches it
- The checkout comes from `--repo`, then `GENBA_REPO`, then the embedded `GENBA_SOURCE_DIR` build define; an empty value counts as unset
- Refuses a dirty checkout, a checkout off `main` (unless `--force`), and a binary run from source
- HEAD equal to the built commit reports up to date; `--force` rebuilds anyway
- An idle daemon restarts with its desired cell count; busy cells keep it running with a warning unless `--force`
- A failed stop, restart or scale keeps the new binary and names the recovery command: `genba stop && genba start`, `genba start <n>` or `genba scale <n>`
- A rerun after that failure reports up to date and does not touch the daemon; the printed command is the recovery
- The rerun exits 0 because the order requires up to date on HEAD equal to buildCommit; the previous cell count is not persisted, so it cannot restore the daemon
- `--no-restart` skips daemon handling and prints the restart command
- A daemon lookup that fails after the swap names `genba doctor`; the binary stays updated
- Tests drive `runCli` with a fake process port and a fake daemon on loopback HTTP, swapping a temp binary; no PATH, no network
