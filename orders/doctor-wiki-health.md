---
title: Add wiki and dream health checks to genba doctor
line: standard
priority: medium
---

## Objective

Extend `genba doctor` to report the health of `.genba/wiki/` (page count, broken relative links, stale pages whose covered paths changed since `verifiedAt`) and pending `.genba-local/runs/` summaries waiting for `genba dream`.

## Context

- `apps/genba/src/cli/commands/doctor.ts` runs read-only checks and emits `{ level: 'ok' | 'warn' | 'fail', name, detail }` rows (plain text and `--json`).
- `packages/line/src/wiki.ts` exports `parseWikiPage`, `brokenWikiLinks`, and `parseRunSummary`.
- `packages/line/src/cells.ts` exports `RUNS_DIR` and `runSummaryPathOf`.
- `manifest.wiki` and `manifest.dream.everyMerged` live in `packages/line/src/manifest.ts`.

## Open decisions

- Missing `.genba/wiki/` folder: report `ok` with `no wiki pages` (do not warn or fail repos that do not use the wiki yet).
- Broken relative wiki link level: `warn` or `fail`? Default: `fail` so broken wiki links surface immediately in `genba doctor`.
- Stale wiki page level (paths changed since `verifiedAt`): `warn` with the list of stale page paths.
- Local runs check: count `summary.md` files under `.genba-local/runs/` without calling the forge API (keep `doctor` fast and offline-safe); warn when `count >= manifest.dream.everyMerged` suggesting `genba dream`.

## Out of scope

- Mutating `.genba/wiki/` or deleting `.genba-local/runs/` inside `genba doctor` (doctor stays strictly read-only).
- Adding network calls to check Forge PR status inside `genba doctor`.

## Done when

- [ ] `genba doctor` includes a `wiki` check reporting page count, failing on broken relative links (`brokenWikiLinks`), and warning when any page's `paths` changed since `verifiedAt` (`git diff --stat <verifiedAt>..HEAD -- <paths>`)
- [ ] `genba doctor` includes a `dream runs` check reporting how many `.genba-local/runs/*/summary.md` files exist locally, warning with a `genba dream` hint when the count reaches `manifest.dream.everyMerged`
- [ ] Both checks appear in `--json` output and plain-text output
- [ ] Unit tests in `apps/genba/src/__tests__/doctor.test.ts` cover empty wiki, valid wiki, broken wiki link, stale wiki page, and pending dream runs threshold
- [ ] One ADR entry added in `decisions/`
- [ ] `bun run ci:verify` passes
- [ ] `bun run nitpick:check` passes
