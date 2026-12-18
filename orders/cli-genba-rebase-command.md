---
title: Add genba rebase command with clean fast-path and herdr rebase line
line: feature
priority: high
plan: pr-rebase
depends_on: cell-rebaser-role-and-rebase-line
---

## Objective

Add `genba rebase [slug|pr]` to check open delivered PRs for conflicts, fetch each PR branch into a worktree, attempt a clean `git rebase` fast-path first (quality-gate + force-with-lease push with zero LLM cost), and fall back to running the `rebase` line in a temporary Cell and temporary `herdr` workspace when conflicts occur.

## Context

- `apps/genba/src/cli/main.ts` registers CLI commands; `apps/genba/src/cli/commands/sync.ts` and `apps/genba/src/cli/commands/checks.ts` query delivered orders from the running daemon via `requireDaemon(deps)` and `allOrders(api)`.
- `apps/genba/src/standalone/main.ts` (`runOrderOnce`) runs an embedded Factory (`createEmbeddedFactory`) with a temporary Cell `once-<hex>` and temporary `herdr` workspace (`createHerdrWorkspaces` + `factory.homes.open(cellId)`), closing the workspace on delivery and keeping it open on failure.
- `apps/genba/src/cli/services/doctor-probes.ts` (`herdrCheck`) probes whether a `herdr` server is running via `herdr status server`.

## Verify first

- Check `apps/genba/src/cli/main.ts` `USAGE` string and command dispatch tests in `apps/genba/src/__tests__/`.
- Check how `apps/genba/src/standalone/main.ts` reads `.genba/lines/<name>.yml` and whether `genba rebase` should fall back to the built-in `rebase` line template if `.genba/lines/rebase.yml` has not been generated in an older repo yet.
- Check `apps/genba/src/cli/services/cleaner.ts` to confirm temporary rebase worktrees do not confuse `genba clean`.

## Open decisions

- When `genba rebase` runs without an argument | rebase only open delivered PRs that report conflicts (or fail a dry check); when a specific `<slug>` or `<pr>` is passed, also rebase if the branch is behind its base branch even without conflicts.
- When `genba rebase <pr-number>` is given a PR number not tracked as a delivered order in the daemon | look up PR metadata directly via `forge.getPrInfo` and still rebase it without requiring a matching daemon order; when no argument or an order slug is given, query the running daemon like `genba sync`.
- When `.genba/lines/rebase.yml` is missing in the target repo | fall back to the built-in `rebase` line definition (with repo verify checks / operators from `.genba/config.json`) so existing repos work immediately without re-running `genba init --force`.

## Out of scope

- Modifying `genba sync` behavior.
- Auto-merging PRs after rebase.
- Changing PR title or PR description body during rebase.

## Done when

- [ ] `genba rebase [slug|pr] [--line <name>] [--dry-run] [--json]` is registered in `apps/genba/src/cli/main.ts` and documented in `USAGE`
- [ ] Pre-check queries PR metadata (`getPrInfo`), skips non-open PRs, and fetches `origin/<baseBranch>` and `origin/<headBranch>` into an isolated worktree while recording the fetched remote `headSha` as `replaces` for force-with-lease push safety
- [ ] Clean fast-path: runs `git rebase origin/<baseBranch>`; if clean, runs the `rebase` line's `quality-gate` commands, runs secret scanning on commits, pushes with `--force-with-lease` (`replacing = headSha`), removes the worktree, and invokes zero LLM agents
- [ ] Conflict path: leaves the worktree in conflict state (with conflict files and PR commit summaries in the synthetic rebase order body) and runs the `rebase` line in an embedded temporary Cell (`once-<hex>`)
- [ ] Temporary `herdr` workspace: probes `herdr status server`; if running, forces `herdr: true` for the rebase run so agent progress opens in a temporary `herdr` workspace (closed automatically on success, kept on failure); if `herdr` is not running, falls back to headless with a single clear note
- [ ] Recovery: if `quality-gate` fails on the clean fast-path, or the agent blocks/fails, nothing is pushed, the remote PR branch is untouched, and exit code is non-zero (`EXIT.refused`)
- [ ] `--dry-run` reports which PRs would be rebased vs skipped without fetching, mutating worktrees, or pushing
- [ ] Tests cover: single slug target, single PR target, multi-PR scan skipping clean/merged PRs, clean fast-path (no agent invoked + force-with-lease push), conflict path invoking `rebase` line with `herdr` workspace and headless fallback when `herdr` is down, and recovery on failed push / failed quality-gate
- [ ] `bun run test` passes
- [ ] `bun run lint` passes
- [ ] `bun run check-types` passes
- [ ] `bun run format:check` passes
