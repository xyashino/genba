---
scope: genba
summary: Add wiki and dream run checks to genba doctor
why: Surface broken wiki links, stale pages and pending dream runs before they rot
date: 2026-11-29
tags: [doctor, wiki, dream]
---

- Add `wiki` check to `genba doctor`: page count, broken relative links (fail), pages whose `paths` changed since `verifiedAt` (warn)
- Add `dream runs` check: count local `.genba-local/runs/<orderId>/summary.md`, warn with `genba dream` hint once count reaches `manifest.dream.everyMerged`
- Missing `.genba/wiki/` reports `ok` with `no wiki pages`
- Both checks read files and run local git only, no forge calls; doctor stays read-only
- Stale check skips pages whose `verifiedAt` is not a hex commit id, so it never reaches git as an option
- Wiki frontmatter parses with the YAML failsafe schema, so an all-digit short SHA stays text and keeps its leading zeros
- Wiki links may target any file in `.genba/wiki/`, not only `.md` pages
- Unit tests in `apps/genba/src/__tests__/doctor.test.ts` cover empty wiki, valid wiki, broken link, stale page, and dream threshold
