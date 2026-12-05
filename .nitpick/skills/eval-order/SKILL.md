---
name: eval-order
description: "Compare two variants of one Genba order (lines, models, role prompts, rules or memory) with genba run --once --no-deliver, collect run metrics, judge both diffs blind and print a side-by-side report. ONLY activate when the user explicitly asks (e.g. 'use eval-order', 'compare lines', 'eval this order'). Never activate automatically."
---

# Eval Order

## Role

Run A/B eval of one order. Two variants run in isolated local worktrees. Nothing pushed. Set up runs, collect signals, run blind judge, report. Do not write feature. Do not edit either variant's diff.

Trusted repos and orders only. Runs use user's rights and runner permission modes.

## Activation

Explicit ask only. Never start eval because order file exists.

## 1. Setup

1. Confirm target `order.md`. No `depends_on`. Order status is `queued` (`--once` refuses any other status). Slug not imported in queue.
2. Pin one base SHA shared by both variants and pass it to every run as `--base <pinned-sha>`:

   ```sh
   git fetch origin && git rev-parse origin/main
   ```

   Recipe 3 is the only exception: it compares two `--base` refs.

3. Define variants:
   - Line or model: `--line <a>` and `--line <b>`. Each must name existing `.genba/lines/<name>.yml`.
   - Role prompt: edit `.genba/roles/<role>.md` at repo root. Roles read from repo root at run time. See sequencing rule in step 2.
   - Rules or memory: `--base <ref-a>` and `--base <ref-b>` (recipe 3).
4. Slugs: `<slug>-eval-a` and `<slug>-eval-b`. Run refused when `genba/<slug>-eval-a` exists. Remove old branch only after asking user.
5. Edits to repo-root `.genba/lines/` or `.genba/roles/` are uncommitted scratch. Never commit them.

## 2. Execute

```sh
genba run <order.md> --once --no-deliver --slug <slug>-eval-a --base <pinned-sha> [--line <a>]
genba run <order.md> --once --no-deliver --slug <slug>-eval-b --base <pinned-sha> [--line <b>]
```

- `--base <pinned-sha>` is required in every run (recipes 1, 2, 4). Without it each run starts from the branch tip at its own worktree creation, so A and B can differ.
- `--line` is omitted for role-prompt variants (recipe 2).
- Each run blocks until order settles. Start in background, wait for completion notice. No polling with sleep.
- Run both in parallel only when both read same repo-root roles and lines. Otherwise run one, change repo-root file, run other.
- After repo-root edit run, put original file back. Ctrl+C or blocked run keeps worktree and branch. Delivered local run removes worktree, keeps `genba/<slug>`.

## 3. Collect deterministic signals

Find each run folder by metrics slug. Folder name is internal order id, do not guess it:

```sh
ls -t .genba-local/runs/*/metrics.json | xargs grep -l '"slug": "<slug>-eval-a"' | head -1
```

Newest match wins. If more than one folder matches, name the chosen folder id in the report; older runs stay in `.genba-local/runs/` for inspection.

From that folder read:

- `metrics.json`: `status` (`delivered` | `blocked` | `failed`), `baseSha`, `durationMs`, `diff` (`filesChanged`, `insertions`, `deletions`), `stations[]` (`stationId`, `attempts`, `outcome`, `runner`, `model`, `durationMs`, `costUsd`, `usage`).
- `summary.md` if present: notes, failures, escalation summary. Written on delivery or escalation only. `failed` run may have none.
- `diff.patch`: the change. Empty means no change.

Derive per variant:

- Pass: `status` is `delivered`.
- Retries: sum of `attempts - 1` over stations.
- Cost and tokens: sum `costUsd` over stations. Tokens: sum `usage.inputTokens` and `usage.outputTokens` over stations, and report `usage.cacheReadTokens` and `usage.cacheWriteTokens` apart. Missing stays "n/a".

Before judging, compare `baseSha` in both `metrics.json`. If they differ, stop, report the mismatch to the user and do not judge. Recipe 3 is exempt: its bases differ on purpose, so each candidate's rules come from its own `baseSha` (step 4.3).

No `metrics.json` means run ended before delivery. Report no result. Do not judge it.

## 4. Blind judge

1. Coin flip: Variant A or B becomes `Candidate 1`, other becomes `Candidate 2`. Keep mapping in own notes. Never write it to a file judge can read.
2. Copy each `diff.patch` to scratchpad as `candidate-1.patch` and `candidate-2.patch`. Keep copies outside repo. In the copies only (never the run folder), replace every line that names a variant's slug, line, role, `eval-a`, `eval-b` or `eval/<name>` with `[redacted]`. Tell the user the judge saw redacted patches.
3. Spawn one fresh read-only subagent (Agent tool, `subagent_type: "Explore"`). Give it only:
   - order body,
   - two patch paths,
   - per candidate: status, station id, outcome, attempts. No `baseSha`, runner, model, line, slug or branch,
   - rules SHA for the rules it may read:
     - recipes 1, 2, 4: the one pinned SHA from step 1.2, same for both candidates,
     - recipe 3: each candidate gets its own run's `baseSha` from its `metrics.json`.
   - instruction: read only the two patch files and tracked `.nitpick/rules/coding.md`, `typescript.md` and `testing.md` at the given SHA (`git show <sha>:<path>`). Do not run `git branch`, `git log` or `git worktree`. Do not open `.worktrees/`, `.genba-local/` or any `genba/` branch. Write nothing.
   - Read-only and blind hold by instruction only. Explore has Bash, so git metadata stays reachable. Instruction is the only guard.
   - Recipe 3 weakens blindness further: the judge may diff the two rule sets and infer which candidate is which. Keep the shuffled `Candidate 1`/`Candidate 2` labels and say so in the report.
4. Rubric. Score 1-5 each, with `file:line` citations:
   - Spec coverage: every requirement in order body done.
   - Correctness and edge cases: logic holds, edges handled, no regressions.
   - Code minimalism and rule adherence: smallest change. `coding`, `typescript` and `testing` rules followed from `.nitpick/rules/`.
   - Test quality: behavior tests on public interface, short user-story names, no internals.
   - Limit: `decision-log` and `rich-commit` rules are inline in `.nitpick/config.ts`, not tracked under `.nitpick/rules/`, so no SHA holds them. The judge does not score commit or ADR rules.
5. Verdict: `Candidate 1`, `Candidate 2` or `tie`.

## 5. Report and cleanup

Unblind verdict. Print one table:

| Measure                          | Variant A | Variant B |
| -------------------------------- | --------- | --------- |
| Status                           |           |           |
| Stations (attempts)              |           |           |
| Retries                          |           |           |
| Duration                         |           |           |
| Diff (files, +, -)               |           |           |
| Cost / tokens                    |           |           |
| Spec / correct / minimal / tests |           |           |
| Winner (judge)                   |           |           |

Then 2-4 bullets on key trade-offs, with `file:line` citations from judge.

Then ask before cleanup. Offer to delete `genba/<slug>-eval-a` and `genba/<slug>-eval-b`, their worktrees under `.worktrees/`, any scratch `eval/<name>` branch from recipe 3, and any scratch line or role files you created. Restored role file stays. Keep `.genba-local/runs/` for inspection.

## Recipes

1. **Two lines or models** (whole line runs for each variant): same `--base <pinned-sha>`, `--line <a>` and `--line <b>`.

   ```sh
   genba run <order.md> --once --no-deliver --slug <slug>-eval-a --base <pinned-sha> --line <a>
   genba run <order.md> --once --no-deliver --slug <slug>-eval-b --base <pinned-sha> --line <b>
   ```

   Model A/B: copy `.genba/lines/standard.yml` to `.genba/lines/eval-<x>.yml`, change only `operators.<op>.model`, pass `--line eval-<x>` to variant B and `--line standard` to variant A.

2. **Role prompt edit** (`.genba/roles/`): both runs take the same `--base <pinned-sha>`. Run A first with original role. Edit `.genba/roles/<role>.md`, run B, put original back. File missing: create it with frontmatter `extends: builtin:<role>` and variant text in body, as `docs/lines-and-roles.md` describes. Remove after cleanup is confirmed (step 5). Runs sequential because roles read from repo root at run time.

   ```sh
   genba run <order.md> --once --no-deliver --slug <slug>-eval-a --base <pinned-sha>
   # edit .genba/roles/<role>.md, then:
   genba run <order.md> --once --no-deliver --slug <slug>-eval-b --base <pinned-sha>
   ```

3. **Rules or memory ablation**: scratch branch `eval/<name>` with edit as one local commit. Never push. Resolve `origin/main` to a SHA first (`git fetch origin && git rev-parse origin/main`) and run A against that SHA, B against `--base eval/<name>`. Repo-root files untouched, so runs may go parallel. Judge rules per step 4.3 (own `baseSha` per candidate).

   ```sh
   genba run <order.md> --once --no-deliver --slug <slug>-eval-a --base <main-sha>
   genba run <order.md> --once --no-deliver --slug <slug>-eval-b --base eval/<name>
   ```

4. **Planner role, whole line run**: a 1-station line is not used. Delivery reads `<station>.commit` and `<station>.report` only from outputs the role declares (`sourceOf` in `packages/cell/src/runtime/station-deliver.ts`), and `planner` declares only `plan`. Undeclared outputs return empty; verified by reading code, not by running. So test the planner on the full `feature` line (plan, build, quality-gate, audit all run). Its effect is judged through the builder diff; `plan.md` is not in the judge's input.
   - `doctor` is not covered: its output is `audit.md` in the station folder, which the hard rules forbid reading. Do not run a doctor A/B with this skill.

   Role prompt A/B uses recipe 2 with the same line flag and `--base <pinned-sha>`:

   ```sh
   genba run <order.md> --once --no-deliver --slug <slug>-eval-a --base <pinned-sha> --line feature
   # edit .genba/roles/planner.md, then:
   genba run <order.md> --once --no-deliver --slug <slug>-eval-b --base <pinned-sha> --line feature
   ```

## Hard rules

- Never commit or push eval output: `.genba-local/`, `.worktrees/`, scratch lines or roles, patch copies.
- Never run `genba operator ...`. Never run `genba start`, `scale` or `stop` unless user asks.
- Keep judge blind. Never show it variant mapping, runner, model or slug.
- Inside run folders read only `metrics.json`, `summary.md` and `diff.patch`. Reading `order.md`, rules and this skill outside run folders is fine. Never read or print `.env*`, key files or tokens. `attempt` files may hold secrets.
- Personal or sensitive data seen anywhere: stop everything, tell user.
