---
title: Forge Delivery and Safety
summary: PR and Andon layout, human-edit markers, secret scanning, and gh CLI quirks
paths:
  - packages/cell/src/adapters/forge/**
  - packages/cell/src/runtime/station-deliver.ts
  - packages/line/src/secrets.ts
sources:
  - docs/lines-and-roles.md
  - decisions/20261128-184108-genba-make-delivery-pr-body-safe.md
  - decisions/20261129-104500-repo-fix-factory-stalls.md
  - decisions/20261129-111457-genba-fix-andon-report.md
verifiedAt: 1906b4d
---
# Forge Delivery and Safety

See [Index](./index.md) and [Cell Runtime and Guards](./cell-runtime-and-guards.md).

## GitHub & GitLab Quirks

- GitHub PR and issue edits MUST use `gh api` (not `gh pr edit`), because `gh pr edit` 2.46 fails on Projects (classic) (`decisions/20261129-104500-repo-fix-factory-stalls.md`).
- Andon issue lookup matches the body marker without relying on label filters so issues do not duplicate.
- `genba test pr` exercises real forge create/update flows; never run in CI because it requires a write token and leaves test PR/issue to close (`decisions/20261129-130000-repo-add-main-guards.md`).

## PR Body & Human Edits

- Delivered PR sections order: `Summary`, `Changes`, `Decision`, `Verification`, then collapsed `Work order`, `Builder report`, `Audit output`, `Stations` (`packages/cell/src/domain/pr-body.ts`).
- Genba writes only between `<!-- genba:start -->` and `<!-- genba:end -->`; missing or broken markers keep the existing description and emit a warning instead of overwriting human text.
- Hand-edited PR and Andon titles are preserved on republish; size limits trim collapsed sections first and stay under 131000 bytes (Linux argv limit).
- Doctor and mechanic outputs must stay self-contained without `.cell/` paths or operator commands (`decisions/20261129-111457-genba-fix-andon-report.md`).

## Secret Scanning & Redaction

- Before any push or publish, `outgoingFindings` scans all commits in `base..HEAD` plus PR/issue titles and bodies (`packages/line/src/secrets.ts`, `packages/cell/src/runtime/station-deliver.ts`).
- Any secret finding aborts push/publish and reports kind and location only, never the value.
- Sinks (timeline, logs, archived run files, `summary.md`, outcomes, forge CLI errors) pass through `redactSecrets`.
