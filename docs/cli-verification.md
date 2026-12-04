# CLI verification

Real-binary status of the runner and forge CLIs Genba wraps. Re-check with:

- `bun run verify:cli`: checks each installed runner's argv against its own `--help`, and runs `gh` list calls. No model calls.
- `bun run verify:cli --live`: also runs each installed runner through `genba run --once` in a disposable repo. Spends model tokens. Set `VERIFY_MODEL` to pick the model; unset uses each CLI's default.

A runner passes live when the run's summary reports `outcome: delivered` (the operator's `genba operator done` was accepted, and deliver ran) and `parseOutput` reads usage and a session id from the real stdout. The disposable repo gets a local bare `origin`, since deliver needs a remote.

## Runners

Host: Debian 13, Linux 6.12, 2026-12-04.

| Runner      | Binary         | Version               | Status                                                                                                    |
| :---------- | :------------- | :-------------------- | :-------------------------------------------------------------------------------------------------------- |
| claude      | `claude`       | 2.1.336 (Claude Code) | Verified live: delivered, session id and usage parsed from headless JSON                                  |
| antigravity | `agy`          | 1.5.23                | Verified live: delivered, session id and usage parsed from headless JSON                                  |
| cursor      | `cursor-agent` | 2026.11.22-e9042b2    | Unverified: installed, not logged in (`Authentication required`); needs `agent login` or `CURSOR_API_KEY` |
| codex       | `codex`        | not installed         | Unverified                                                                                                |
| opencode    | `opencode`     | not installed         | Unverified                                                                                                |
| copilot     | `copilot`      | not installed         | Unverified                                                                                                |

## Forge

| Forge  | Binary | Version       | Status                                                                     |
| :----- | :----- | :------------ | :------------------------------------------------------------------------- |
| GitHub | `gh`   | 2.46.0        | Verified read-only: `pr list`, `issue list` with the adapter's JSON fields |
| GitLab | `glab` | not installed | Unverified                                                                 |

## Findings

- Claude read mode does not block every write. A read-permission run created a file while `--disallowedTools Write,Edit,MultiEdit,NotebookEdit` was set, and `permission_denials` was empty. The tool used was not captured; a shell write is the likely path. Read-mode sandboxing is tracked in `fix-runner-read-modes`.
- Claude read mode: the run above did not show whether `genba operator done` or the heredoc guidance works, and the live script only runs `permission: write`. Both stay unverified.
- Interactive argv is checked against `--help` only. No runner's interactive command was launched, so the interactive launch stays unverified.
- Antigravity prints `warning: --mode auto is not available for this account; continuing in the default mode.` on stderr. The run still auto-approves through `--dangerously-skip-permissions`, and the parser skips the line.
- No argv or output-schema mismatch was found for claude or antigravity; the adapters were left unchanged.
- The live check first reported exit 1 for claude and antigravity although build passed: the probe repo had no `origin`, so deliver failed and the order escalated. Fixed by giving the probe repo a local bare remote.

## Remaining

- `codex`, `opencode`, `copilot`, `glab`: not installed on the verification host.
- `cursor-agent`: installed, but no login. Live run fails with `Authentication required`; its JSON schema is unprobed and the adapter's `result` parsing is unverified.
- Claude read mode: heredoc guidance and `genba operator done` in read mode are unverified.
- Interactive launch of every runner is unverified; argv is checked against `--help` only.

Unverified CLIs stay listed in [issues/real-cli-behaviour-unverified.md](../issues/real-cli-behaviour-unverified.md).
