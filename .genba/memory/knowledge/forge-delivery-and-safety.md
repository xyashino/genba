---
title: Forge Delivery and Safety
summary: PR/MR templates, delivered body layout, human edits, size limits, Andon handoff, secret scanning, and gh/glab quirks
paths:
  - packages/cell/src/adapters/forge/**
  - packages/cell/src/runtime/station-deliver.ts
  - packages/cell/src/domain/pr-body.ts
  - packages/cell/src/domain/pr-template.ts
  - packages/cell/src/domain/description.ts
  - packages/line/src/secrets.ts
  - packages/forge/**
sources:
  - packages/cell/src/runtime/station-deliver.ts
  - packages/cell/src/domain/pr-body.ts
  - packages/cell/src/domain/pr-template.ts
  - packages/cell/src/domain/description.ts
  - packages/line/src/secrets.ts
  - packages/cell/src/adapters/forge/forge.ts
  - packages/forge/src/gh.ts
  - packages/forge/src/glab.ts
  - .genba/memory/decisions/20261128-184108-genba-make-delivery-pr-body-safe.md
  - .genba/memory/decisions/20261129-104500-repo-fix-factory-stalls.md
  - .genba/memory/decisions/20261129-111457-genba-fix-andon-report.md
  - .genba/memory/decisions/20261129-224849-genba-add-pr-templates.md
  - .genba/memory/decisions/20261130-000527-genba-fix-andon-issue-link.md
  - .genba/memory/decisions/20261130-223328-repo-remove-order-on-merge.md
  - .genba/memory/decisions/20261218-230709-genba-add-rebaser-role-and-rebase-line.md
  - .genba/memory/decisions/20261219-231635-genba-run-kaizen-before-pr-create.md
  - .genba/memory/decisions/20261220-143700-genba-add-rebase-pr-label.md
verifiedAt: b637068
---
# Forge Delivery and Safety

See [Index](./index.md), [Lines, Roles, and Cell Runtime](./lines-and-roles.md), and [Order Lifecycle and Factory](./order-lifecycle.md).

## GitHub & GitLab Quirks

- GitHub PR/issue edits MUST use `gh api` (not `gh pr edit`), because older `gh` releases [fail on Projects (classic)](../notes/forge/gh-edit-uses-api.md).
- Andon issue lookup matches body marker (`genba:andon:<slug>`) without label filters so issues do not duplicate. Refused issue updates still return the found issue with warning `andon issue not updated`.
- CI lookup (`ForgePort.getPrChecks`) reads `statusCheckRollup` on `gh` (`SKIPPED` = pass) and head pipeline jobs on `glab` (ignores retried/skipped jobs).
- PR info lookup (`ForgePort.getPrInfo`) maps `gh` `UNKNOWN` and `glab` `checking`/`unchecked`/`cannot_be_merged_recheck` `detailed_merge_status` to `mergeable: 'unknown'`; `glab` `has_conflicts` or `conflict` maps to `'conflicting'`.
- `PublishPrSpec` supports optional `preserveTitle`, `labels`, and `removeLabels` (`packages/forge/src/types.ts`, forwarded by `createForgeRouter`). `gh` uses `label create` + `gh api` POST/DELETE on `issues/<id>/labels` (ignoring 404 on DELETE); `glab` uses `label create` + `mr update --label/--unlabel`. Label `ForgeError`s record warnings instead of failing delivery.
- `genba test pr` tests real forge create/update flows; never run in CI (needs write token and leaves test PR/issue).

## Order File Removal & Decision Records

- After secret scan and before push, `deliver` removes tracked `orders/<slug>.md` in its own `chore(orders)` commit so delivered orders do not re-import (`station-deliver.ts`), unless `job.skipOrderRemoval` is set or `deliver.to === 'branch'`. `GitPort.removeTracked` leaves untracked orders alone and commits with `--no-verify`.
- When `deliver.to === 'branch'`, `deliver` pushes the branch (using `.cell/replaces` or `job.replacesSha` for force-with-lease) and skips `publishPr`; `deliver.commit` is optional in line YAML.
- `requireAdr` needs one new file under `<memory>/decisions/`; delivered PR `Decision` section lists new entries there.

## PR/MR Template (`.genba/templates/pr.md`)

Read from repo root (never worktree). Missing file uses built-in `DEFAULT_PR_TEMPLATE` (the only built-in fallback for repo files).

Placeholders (`{{name}}`, trimmed alone on a line, max once each): `{{summary}}`, `{{changes}}`, `{{decision}}`, `{{verification}}`, `{{audit_output}}`, `{{work_order}}`, `{{builder_report}}`, `{{stations}}`, `{{agent_runs}}`.

Grammar (`pr-template.ts`, <= 16 KiB after LF normalization):
- Every non-comment line is: blank, `{{name}}`, static ATX heading, thematic break (`---`/`***`/`___` after blank or file start), built-in `<details><summary>LABEL</summary>{{...}}</details>` (`Audit output`, `Work order`, `Builder report`, `Stations`, `Agent runs`), or static text (no `{{`, `}}`, `<`, code fences, setext underlines, or bare list/quote markers).
- Empty values drop their line/collapsed block and empty headings.
- Verification guard: any heading containing `Verification` must read `Verification` and hold `{{verification}}`; only `{{verification}}` may stand bare in verification sections; no `{{verification}}` in template appends `## Verification` automatically.
- Invalid template stops delivery with `env_error` before push; `genba doctor` checks `pr template`.

## Delivered Body, Human Edits & Size Limits

Default sections: `Summary` (`## Objective` else first paragraph else title), `Changes` (`commit.txt` body), `Decision`, `Verification` (recorded gate commits + audit verdict, never faked), and collapsed `Work order`, `Builder report` (scrubbed of `.cell/`), `Audit output`, `Stations`, `Agent runs`. Inserted text cannot inject headings, fences, `<details>`, or genba markers.

- Human edits: Genba writes only between `<!-- genba:start -->` and `<!-- genba:end -->`. Missing/broken markers preserve existing description with warning. Hand-edited titles stay (`genba:title` marker tracks Genba-set titles). Only `open` PR/MR is reused.
- Size limits: GitHub 65536 chars, GitLab 1 MB, Linux argv `< 131000` bytes, title `<= 255` chars. Shortens collapsed sections first, then Changes/Decision, then `Summary`; markers, `Summary`, and `Verification` survive.

## Blocked-Work Handoff (`Escalate`)

- Opens/updates Draft PR/MR + `genba:andon` issue with `Work Order`, `Completed` stations, failure/diagnosis, `Incident` id, and `Resume` command (`run --once` omits `Resume`). Not templated.
- Non-rebase orders title Draft PRs `chore(genba): WIP <order.title>`. Rebase orders (`line === 'rebase'` or `slug` starting with `rebase-pr-`) set `preserveTitle: true`, skip the `WIP` prefix, and attach `genba:rebase` (`1D76DB`). `glab` still omits `--title` when `preserveTitle` is set and draft state is unchanged.
- `scrubLocalPaths` (`pr-body.ts`) strips ANSI codes, replaces repo root with `<repo>`, `/home/<user>`/`/Users/<user>`/`/root` prefixes with `~`, known OS absolute paths with `[local path]`, `user@host` with `[user@host]`, and `.cell/` paths with `genba run file`. Best effort: bare hostnames and custom roots are not scrubbed.
- Doctor and mechanic reports must stay self-contained without `.cell/` paths or operator commands.

## Secret Scanning & Redaction

- Before any push/publish, `outgoingFindings` scans all commits in `base..HEAD` (messages, filenames, added lines including later-deleted lines), PR/issue titles and bodies, raw template, and raw Builder report (`packages/line/src/secrets.ts`). Escalation also scans raw goal, failure, and diagnosis.
- For `deliver.to === 'new-pr'`, `runMemoryAutoUpdate` runs after template checks, initial secret scan, and order removal. `station-deliver.ts` then re-runs `outgoingFindings` on commits added by `kaizen`; a finding, `pushBranch` error, or `publishPr` error rolls the worktree back (`resetHard` + `discardChanges`) to `beforeMemorySha` (when a memory commit exists).
- Covered: private keys, GitHub/GitLab/AWS/Anthropic/OpenAI tokens. Finding aborts push/publish with kind and location only.
- Sinks (timeline, logs, archived run files, `summary.md`, outcomes, forge CLI errors, incident diagnosis) pass through `redactSecrets`; live `herdr` panes and `genba watch --full` stay raw.
