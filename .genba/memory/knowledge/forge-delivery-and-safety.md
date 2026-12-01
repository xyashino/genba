---
title: Forge Delivery and Safety
summary: PR templates, Andon handoff, human-edit markers, secret scanning, CI lookups, and forge CLI quirks
paths:
  - packages/cell/src/adapters/forge/**
  - packages/cell/src/runtime/station-deliver.ts
  - packages/cell/src/domain/pr-body.ts
  - packages/cell/src/domain/pr-template.ts
  - packages/cell/src/domain/description.ts
  - packages/line/src/secrets.ts
  - docs/lines-and-roles.md
sources:
  - docs/lines-and-roles.md
  - .genba/memory/decisions/20261128-184108-genba-make-delivery-pr-body-safe.md
  - .genba/memory/decisions/20261129-104500-repo-fix-factory-stalls.md
  - .genba/memory/decisions/20261129-111457-genba-fix-andon-report.md
  - .genba/memory/decisions/20261129-224849-genba-add-pr-templates.md
  - .genba/memory/decisions/20261130-000527-genba-fix-andon-issue-link.md
  - .genba/memory/decisions/20261130-101820-genba-add-checks-command.md
  - .genba/memory/decisions/20261130-223328-repo-remove-order-on-merge.md
verifiedAt: 6bc2628
---
# Forge Delivery and Safety

Full PR template grammar, body limits and handoff scrub rules: `docs/lines-and-roles.md`.

See [Index](./index.md), [Cell Runtime and Guards](./cell-runtime-and-guards.md), and [Order Lifecycle and Factory](./order-lifecycle.md).

## GitHub & GitLab Quirks

- GitHub PR and issue edits MUST use `gh api` (not `gh pr edit`), because `gh pr edit` of older releases [fails on Projects (classic)](../notes/forge/gh-edit-uses-api.md) (`.genba/memory/decisions/20261129-104500-repo-fix-factory-stalls.md`).
- Andon issue lookup matches the body marker without relying on label filters so issues do not duplicate.
- A refused Andon issue update (`gh` or `glab`) still returns the found issue, with an `andon issue not updated` warning, so the incident keeps its link.
- CI lookup (`ForgePort.getPrChecks`) reads `statusCheckRollup` on `gh` and head pipeline jobs on `glab`, ignoring retried and skipped `glab` jobs. On `gh`, a `SKIPPED` conclusion counts as passing.
- `genba test pr` exercises real forge create/update flows; never run in CI because it requires a write token and leaves test PR/issue to close (`.genba/memory/decisions/20261129-130000-repo-add-main-guards.md`).

## Order File Removal

- After the secret scan and before the push, `deliver` deletes a tracked `orders/<slug>.md` in its own `chore(orders)` commit, so delivered orders are not imported again after merge (`packages/cell/src/runtime/station-deliver.ts`).
- `GitPort.removeTracked` leaves untracked order files alone and commits with `--no-verify` (`packages/cell/src/adapters/git/git.ts`).

## Decision Records

- `requireAdr` needs exactly one new file under `<memory>/decisions/`; the PR `Decision` section lists new files there (`packages/cell/src/runtime/station-deliver.ts`).

## PR Template

- The delivered PR/MR body is rendered from `.genba/templates/pr.md`, read from the repo root. A missing file uses the built-in `DEFAULT_PR_TEMPLATE`, the one exception to no built-in fallback for repo files.
- Placeholders: `summary`, `changes`, `decision`, `verification`, `audit_output`, `work_order`, `builder_report`, `stations`. The grammar is strict (`packages/cell/src/domain/pr-template.ts`).
- An invalid template stops delivery before any push with an `env_error`; `genba doctor` has a `pr template` check.
- A template cannot hand-write a passed check: the verification section is guarded, and it is appended if `{{verification}}` is absent.

## PR Body & Human Edits

- Genba writes only between `<!-- genba:start -->` and `<!-- genba:end -->`; missing or broken markers keep the existing description and emit a warning instead of overwriting human text.
- Hand-edited PR and Andon titles are preserved on republish; size limits trim collapsed sections first and stay under 131000 bytes (Linux argv limit).
- Doctor and mechanic outputs must stay self-contained without `.cell/` paths or operator commands (`.genba/memory/decisions/20261129-111457-genba-fix-andon-report.md`).

## Blocked-Work Handoff

- The draft PR/MR and Andon issue carry the goal, completed stations, failure, diagnosis, incident id, and resume commands. `run --once` has no resume command.
- `scrubLocalPaths` (`packages/cell/src/domain/pr-body.ts`) removes local paths and `user@host` strings. It is best effort: other path roots and bare host names are not detected.

## Secret Scanning & Redaction

- Before any push or publish, `outgoingFindings` scans all commits in `base..HEAD` plus outgoing titles and bodies (`packages/line/src/secrets.ts`, `packages/cell/src/runtime/station-deliver.ts`).
- It also scans the raw PR template and Builder report, so text the layout drops is covered. Escalation also scans the raw goal, failure, and diagnosis, because scrubbing can hide a token.
- Any secret finding aborts push/publish and reports kind and location only, never the value.
- Sinks (timeline, logs, archived run files, `summary.md`, outcomes, forge CLI errors) pass through `redactSecrets`.
