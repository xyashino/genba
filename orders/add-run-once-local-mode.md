---
title: Add local-only mode and run overrides to genba run --once
line: feature
priority: high
plan: eval
---

## Objective

Add `--no-deliver`, `--slug <name>`, `--line <name>`, and `--base <ref>` flags to `genba run <order.md> --once` so an order can be executed end to end locally without pushing branches or opening PRs/issues, and export `diff.patch` and `metrics.json` into the local run folder for side-by-side comparison.

## Context

- `apps/genba/src/cli/main.ts` parses CLI flags with `parseArgs` and dispatches `genba run <order.md> --once` to `runOnce` in `apps/genba/src/standalone/main.ts`.
- `apps/genba/src/standalone/main.ts` derives the lock (`once-<slug>.lock`), branch (`orderBranchOf(order.slug)` -> `genba/<slug>`), and worktree (`.worktrees/<slug>`) from `order.slug`, and refuses if `genba/<slug>` already exists.
- `packages/cell/src/runtime/worktree.ts` resolves the starting ref in `resolveBaseBranch`.
- `packages/cell/src/runtime/station-deliver.ts` handles delivery (push + PR/MR) and escalation (WIP push + Draft PR/MR + Andon issue).
- `docs/lines-and-roles.md` documents `genba run <order.md> --once` and `.genba-local/runs/<orderId>/`.

## Verify first

- Inspect `packages/cell/src/runtime/loop.ts` and `packages/cell/src/runtime/station-deliver.ts` to confirm how `deliver` and `escalate` decide whether to call `forge` and `git.push`, and where `.genba-local/runs/<orderId>/summary.md` is written.
- Inspect `packages/cell/src/runtime/worktree.ts` (`ensureWorktree`) to confirm how a local ref or commit SHA behaves when `origin/<base>` exists.
- Inspect `packages/line/src/order.ts` and `packages/line/src/runtime-paths.ts` for slug validation (`isAssetName` or order slug regex).

## Requirements

- CLI flags on `genba run <order.md> --once` (`apps/genba/src/cli/main.ts`, `apps/genba/src/standalone/main.ts`):
  - `--no-deliver`: run the full line (changeover, operator stations, quality gates, audit, mechanic) but skip `git push`, PR/MR creation, and Andon issue creation on both delivery and escalation. Keep the local branch `genba/<slug>` and remove the worktree on clean completion (keep worktree on failure/interrupt, matching existing `--once` behaviour).
  - `--slug <name>`: override `order.slug` for the run (validated with the same slug rule as order files), isolating lock, branch `genba/<slug>`, and worktree `.worktrees/<slug>` so two runs of the same order file can run in parallel.
  - `--line <name>`: override the order's `line` for the run.
  - `--base <ref>`: override the starting git ref/commit for the worktree instead of `origin/<baseBranch>` / `<baseBranch>`. Fail early with a clear `CliError` if `<ref>` does not resolve in git.
  - Refuse `--no-deliver`, `--slug`, `--line`, and `--base` when `--once` is not set, with a clear usage error.
- Local eval artifacts in `.genba-local/runs/<orderId>/`:
  - Write `diff.patch` containing `git diff <baseSha>..HEAD` for the completed run (empty file when no diff).
  - Write `metrics.json` containing: `slug`, `orderTitle`, `line`, `baseSha`, `headSha`, `branch`, `status` (`delivered` | `blocked` | `failed`), `durationMs`, `diff` (`filesChanged`, `insertions`, `deletions`), and per-station records (`stationId`, `attempts`, `outcome`, `runner`, `model`, `durationMs`, plus usage/cost fields if recorded on the job).
- Keep `packages/factory` free of `git`/`forge` imports and respect all ESLint architecture boundaries.
- Update `USAGE` in `apps/genba/src/cli/main.ts` and document the flags and artifacts in `docs/lines-and-roles.md`.
- Add unit and black-box E2E tests covering:
  - `--no-deliver` completes without calling `git.push` or `forge`, keeps `genba/<slug>`, and writes `diff.patch` and `metrics.json`.
  - `--slug` allows two runs of the same order file without branch/lock collision.
  - `--line` overrides the order's line.
  - `--base` starts the worktree from the specified commit/branch and fails cleanly on an unknown ref.
  - Flags rejected without `--once`.

## Open decisions

- `--no-deliver` without `--slug`: default is to use the order's slug as-is (failing if `genba/<slug>` exists, same as normal `--once`); caller passes `--slug` when running multiple variants.
- `genba dream` interaction: default is that `--no-deliver` runs have `prNumber: null`, so `genba dream` already skips them without extra changes.

## Out of scope

- Daemon-queued `genba run` (without `--once`) or `genba orders import`.
- `genba dream --no-deliver`.
- Built-in `judge` role or `genba eval` CLI subcommand.

## Done when

- `bun run test` passes across affected packages (`apps/genba`, `packages/cell`, `packages/line`).
- `bun run lint`, `bun run check-types`, and `bun run format:check` pass.
- `genba run <order.md> --once --no-deliver --slug <alt> --line <line> --base <ref>` runs end to end in tests with zero forge/push calls and produces `diff.patch` and `metrics.json` under `.genba-local/runs/<orderId>/`.
- `docs/lines-and-roles.md` documents the new flags and artifacts.
