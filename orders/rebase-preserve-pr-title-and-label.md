---
title: Preserve PR title on rebase and use genba:rebase label instead
line: standard
type: fix
priority: medium
---

## Objective

Keep an existing pull request's original title during `genba rebase` (including when the rebase line escalates) and mark the PR with a `genba:rebase` label instead of rewriting the title to `chore(genba): WIP Rebase PR #<n> ...`.

## Context

Currently:

- `apps/genba/src/standalone/rebase.ts` builds a synthetic order `rebase-pr-<n>` with title `Rebase PR #<n> (<head> onto <base>)`.
- `packages/cell/src/runtime/station-deliver.ts` line 396 unconditionally sets `const title = 'chore(genba): WIP ${order.title}'` when escalating, overwriting the existing PR title on GitHub (which then leaks into squash-merge commit subjects).
- `packages/forge/src/types.ts` defines `PublishPrSpec` without a `labels` field, while `UpsertIssueSpec` already has `labels?: IssueLabel[]`.
- `packages/forge/src/gh.ts` already creates missing labels and attaches them in `upsertIssue`, but `publishPr` does not support labels.

## Requirements

- Support optional `labels?: IssueLabel[]` (and optional `removeLabels?: string[]` or equivalent) on `PublishPrSpec` in `packages/forge/src/types.ts`, and implement label handling in `packages/forge/src/gh.ts` (and `packages/forge/src/glab.ts` if applicable; failing to create/apply a label records a warning instead of aborting).
- When `genba rebase` runs the rebase line on an existing PR, never overwrite the PR's existing title with `chore(genba): WIP Rebase PR #<n> ...` on escalation or delivery.
- Attach a `genba:rebase` label to the PR while rebase work is in progress / escalated, and do not leave the synthetic `Rebase PR #<n>` text in the PR title.
- Keep `chore(genba): WIP <order.title>` behavior unchanged for normal (non-rebase) orders that escalate.
- Add unit tests covering:
  - `publishPr` creating/applying optional labels (and warning instead of throwing on label failure).
  - Escalation on a rebase order preserving the existing PR title and applying `genba:rebase`.

## Open decisions

- Label color and description: default to a standard neutral/blue hex color and short description `Automated rebase in progress or blocked`.
- Label removal on clean/successful rebase: default is to remove `genba:rebase` once a rebase completes cleanly; keep it attached when escalation/blocking occurs.
- `glab.ts`: default is to support optional `labels` in GitLab too so both forge providers match `PublishPrSpec`, or keep it as a documented no-op warning if `glab` label API differs.

## Out of scope

- Changing the synthetic order slug `rebase-pr-<n>` or the Andon issue title format.
- Changing PR title behavior for regular feature/fix orders outside `genba rebase`.

## Done when

- `PublishPrSpec` supports optional labels and `gh.ts` applies them in `publishPr` without failing delivery on label errors.
- Escalating a `genba rebase` order does not replace the existing PR title with `chore(genba): WIP Rebase PR #<n> ...`.
- The PR receives the `genba:rebase` label on rebase escalation.
- `bun run test`, `bun run lint`, `bun run check-types`, and `bun run format:check` pass for every touched package.
