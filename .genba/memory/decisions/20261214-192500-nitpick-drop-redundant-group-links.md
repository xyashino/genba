---
scope: nitpick
summary: Drop redundant group file links from root rule index
why: Group rules are already inlined in AGENTS.md and CLAUDE.md, so linking group files wasted tokens and invited redundant reads
date: 2026-12-14
---

- `packages/nitpick/src/docs.ts` keeps plain `### Group` headings without linking `rules/<group>.md`
- Prose rules from `ruleFiles` render as `- (A) summary`; inline `rules` render as `- (A) id: summary`
- Standalone file rules (`ownsFile`) keep their direct file links (e.g. `rich-commit`, `msw-backend-mocks`, `decision-log`)
- Rebuilt `packages/nitpick` and ran `nitpick --sync` to refresh `AGENTS.md`, `CLAUDE.md`, `.agents/`, and `.claude/`
