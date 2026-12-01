---
scope: genba
summary: Add repo knowledge wiki and genba dream consolidation flow
why: Persist durable repo knowledge across runs without prompt bloat or parallel PR conflicts
date: 2026-11-29
tags: [wiki, dream, memory, kaizen]
---

- Add `.genba/wiki/` convention (`WIKI_DIR`), `manifest.wiki`, and `manifest.dream.everyMerged` in `@repo/line`
- Add pure wiki parser, path-aware ranker, broken relative link checker, and episodic `summary.md` codec in `@repo/line/wiki`
- Inject compact `## Wiki` index into station prompts in `@repo/cell` so agents read pages and follow links on demand
- Add `allowPaths` role guard and live broken-wiki-link check in `@repo/cell`
- Write deterministic `.genba-local/runs/<orderId>/summary.md` on order delivery or escalation
- Add built-in `kaizen` role (`allowPaths: ['.genba/wiki/**']`) and `dream` line template
- Add `genba dream [--now] [--dry-run] [--json]` command with merged-only Forge PR gate
  - Delete local run folder immediately when MR is `closed`
  - Consolidate `merged` runs once `everyMerged` reached (or `--now`), then delete consolidated local run folders after wiki PR opens
- Seed initial `.genba/wiki/` knowledge pages (`index`, boundaries/tooling, cell runtime/guards, forge delivery/safety, wiki/dream) from repo code and `decisions/`
