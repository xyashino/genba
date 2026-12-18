---
name: eval-order
description: "Run two variants of a Genba order locally with genba run --once --no-deliver, collect metrics, blind-judge diffs, and print A/B comparison report. ONLY activate when user explicitly asks (e.g. 'use eval-order', 'compare lines', 'eval this order'). Never activate automatically."
---

# Eval Order

## Activation

Explicit ask only. Never run automatically.

## Workflow

### 1. Setup

1. Confirm target `order.md` and derive `<slug>` (order filename without `.md`, or user-specified).
2. Pin one shared base commit SHA (`git rev-parse <base>`) unless comparing two `--base` refs for rules/memory A/B.
3. Define Variant A and Variant B (`--line`, `--base`, or repo-root `.genba/roles/` / `.genba/lines/` edits).

### 2. Execute

Run both variants with `--once --no-deliver` and isolated slugs:

```sh
genba run <order.md> --once --no-deliver --slug <slug>-eval-a [--line <line-a>] [--base <sha-a>]
genba run <order.md> --once --no-deliver --slug <slug>-eval-b [--line <line-b>] [--base <sha-b>]
```

- Run in parallel when both share repo-root `.genba/roles/` and `.genba/lines/`.
- Run sequentially if repo-root `.genba/roles/` or `.genba/lines/` are edited between runs.

### 3. Collect deterministic signals

Locate each run folder under `.genba-local/runs/<orderId>/` by matching `slug` (`<slug>-eval-a` / `<slug>-eval-b`) in `metrics.json`. Read:

- `metrics.json`:
  - `status` (`delivered` | `blocked` | `failed`)
  - `durationMs`
  - `diff` (`filesChanged`, `insertions`, `deletions`)
  - `stations[]` (`stationId`, `attempts`, `outcome`, `runner`, `model`, `durationMs`, `costUsd`, `usage`)
- `summary.md`: run outcome, report, and failure notes.
- `diff.patch`: redacted `git diff baseSha headSha`.

### 4. Blind judge

1. Randomly assign Variant A and Variant B to `Candidate 1` and `Candidate 2`. Record mapping privately.
2. Invoke a fresh read-only subagent with ONLY:
   - The order body (strip or hide variant-identifying hints)
   - Anonymized `diff.patch` for `Candidate 1` and `Candidate 2`
   - Gate/audit outcomes (`status`, `stations[].outcome`, `stations[].attempts`, failure notes)
   - Do NOT pass variant labels, branch names, line names, or model names.
3. Score each candidate on fixed rubric (1-5 per criterion):
   - **Spec coverage**: meets all requirements and done-when checks
   - **Correctness & edge cases**: logic soundness, error handling, types
   - **Code minimalism & rule adherence**: smallest change, no dead code/duplication, follows repo rules
   - **Test quality**: black-box behavior tests, edge/recovery coverage
4. Judge outputs scores, `file:line` citations, key trade-offs, and winner: `Candidate 1` | `Candidate 2` | `tie`.

### 5. Report and cleanup

1. Unblind `Candidate 1` / `Candidate 2` back to Variant A / Variant B.
2. Print compact side-by-side table:
   - Deterministic metrics: status, duration, stations/retries, diff stat (`files`, `+ins/-del`), usage/cost (if present)
   - Judge rubric scores + overall winner + key trade-offs with `file:line` citations
3. Ask user before deleting scratch branches `genba/<slug>-eval-a` and `genba/<slug>-eval-b` (and any leftover blocked worktrees under `.worktrees/<slug>-eval-*`):

```sh
git branch -D genba/<slug>-eval-a genba/<slug>-eval-b
```

## Recipes

| Eval case | Setup & execution |
| --- | --- |
| **Compare two lines or models** | Pin one `--base <sha>`. Run `--line <line-a>` vs `--line <line-b>` in parallel. |
| **Validate role prompt edit (`.genba/roles/`)** | Pin one `--base <sha>`. Run Variant A baseline, edit `.genba/roles/<role>.md`, run Variant B sequentially. Revert or commit role edit after. |
| **Validate rules or `.genba/memory/` (ablation)** | Run `--base main` vs `--base <edited-branch>` in parallel (rules and memory come from each worktree). |
| **Test single role (`planner` or `doctor`)** | Use a 1-station line via `--line <single-station-line>` on both variants. |

## Guardrails

- Edit this skill only in `.nitpick/skills/eval-order/`, then run `bun run nitpick:sync`.
- Never alter `.genba-local/` artifacts or `diff.patch` before judging.
- Never delete `genba/<slug>-eval-a` or `genba/<slug>-eval-b` without asking user first.
- Never commit run artifacts (`.genba-local/`, `.worktrees/`).
