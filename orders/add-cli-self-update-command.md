---
title: Add genba update command to rebuild and replace the installed CLI binary
line: standard
priority: medium
---

## Objective

Add `genba update [--repo <path>] [--force] [--no-restart]` so a user can pull the latest Genba checkout, install dependencies, rebuild the compiled binary, atomically replace the installed executable, and restart an idle daemon in one command.

## Context

- `apps/genba/package.json` compiles `apps/genba/dist/genba` with `bun build --compile --define GENBA_BUILD_COMMIT=\"$(git rev-parse HEAD)\" src/bin.ts --outfile dist/genba`.
- `apps/genba/src/types/text-assets.d.ts` declares `GENBA_BUILD_COMMIT: string | undefined` (embedded by `--define`, absent when run from source).
- `scripts/install.mjs` replaces the installed binary using `copyFile` to `<target>.new`, `chmod(0o755)` on POSIX, and `rename` over `<target>` so copying onto a running binary never fails with `ETXTBSY`.
- `apps/genba/src/cli/daemon-link.ts` (`findDaemon`) returns `{ api, health }` for the current repo's daemon, including `health.desired` and each cell's `state` (`'idle' | 'running'`).
- `apps/genba/src/cli/main.ts` routes CLI subcommands and prints `USAGE` on `--help`.

## Requirements

- Embed `GENBA_SOURCE_DIR` (absolute path to the Genba repo root) via `--define` in `apps/genba/package.json` build script, declare it in `apps/genba/src/types/text-assets.d.ts`, and expose it on `CliDeps` (like `buildCommit`).
- Add `genba update [--repo <path>] [--force] [--no-restart]` in `apps/genba/src/cli/commands/update.ts` and wire it in `apps/genba/src/cli/main.ts` (`USAGE`, `parse`, `route`).
- Locate the Genba source checkout in order: `--repo <path>` flag, `GENBA_REPO` env var, embedded `GENBA_SOURCE_DIR`. If missing or not a Genba checkout (no `apps/genba/src/bin.ts`), fail with a `CliError` explaining how to pass `--repo`.
- Pre-flight checks on the source checkout before modifying anything:
  - Fail with `CliError` if the working tree has uncommitted changes (`git status --porcelain` non-empty).
  - Fail with `CliError` if not on the default branch (`main`) unless `--force` is set.
- Update and build order (build before replacing or restarting so a failure never leaves the binary or daemon broken):
  1. Run `git pull --ff-only` in the source checkout.
  2. Check `git rev-parse HEAD` against `buildCommit`: if equal and `--force` is not set, print that `genba` is already up to date and exit 0.
  3. Run `bun install --frozen-lockfile` in the source checkout.
  4. Run `bun run build` in the source checkout and verify `apps/genba/dist/genba` (or `genba.exe` on win32) exists.
  5. Atomically overwrite the installed binary: when running as a compiled binary (`buildCommit !== null`), stage `<target>.new` next to the target binary (`process.execPath`), `chmod 0o755` on POSIX, and `rename` over `<target>`. If running from source (`buildCommit === null`), fail with a `CliError` explaining that self-update only replaces compiled binaries.
- Daemon handling after binary replacement:
  - If `--no-restart` is set, skip daemon checks and print a reminder to restart if a daemon is running.
  - Otherwise, if inside a repo with a running daemon (`findDaemon` non-null):
    - If any cell has `state === 'running'` and `--force` is not set, do not kill the daemon; print a warning naming the active cell(s) and instruct the user to run `genba stop && genba start` once idle (exit 0, binary is already updated).
    - If all cells are idle (or `--force` is set), stop the daemon and start it again with the previous `health.desired` cell count so the new binary is loaded into memory.
- Update `README.md` and `genba --help` to list `genba update`.

## Open decisions

- Target binary path: default is `process.execPath` when running as a compiled binary (so it updates whichever `genba` binary the user invoked, whether `~/.local/bin/genba` or a custom `--prefix`).
- Running from source (`bun apps/genba/src/bin.ts update`): default is refusing to overwrite `bun` itself (`process.execPath` is the `bun` runtime), printing a clear `CliError` telling the user to run `bun run build && node scripts/install.mjs`.
- Active cells during restart: default is updating the binary safely on disk, skipping restart with a clear warning unless `--force` is passed.

## Out of scope

- Downloading prebuilt binaries from GitHub/GitLab Releases (no published releases exist).
- Restarting daemons running in other repositories outside the current working directory.
- Updating `.genba/` config or line files in target repos (`genba init --force` owns that).

## Done when

- [ ] `apps/genba/package.json` embeds `GENBA_SOURCE_DIR` via `--define` alongside `GENBA_BUILD_COMMIT`.
- [ ] `genba --help` and `README.md` document `genba update`.
- [ ] `genba update` pulls (`--ff-only`), installs (`--frozen-lockfile`), builds, and atomically replaces the compiled binary via staged copy + rename.
- [ ] `genba update` exits 0 with an up-to-date message when `HEAD === buildCommit` (without `--force`).
- [ ] `genba update` refuses a dirty source checkout or running from source without touching the binary or daemon.
- [ ] When a daemon is running with idle cells, `genba update` restarts it with the same `desired` cell count; when cells are active, it leaves the daemon running and prints a warning unless `--force` is passed.
- [ ] Unit tests in `apps/genba/src/__tests__/update.test.ts` cover each behaviour above through the CLI public interface without hitting the network or real PATH.
- [ ] `bun run ci:verify` passes.
- [ ] `bun run nitpick:check` passes.
