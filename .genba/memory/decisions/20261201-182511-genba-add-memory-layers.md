---
scope: genba
summary: Move the wiki into layered repo memory with checked sources
why: PR numbers could not be followed or verified, and one flat wiki folder had no place for notes or run summaries
date: 2026-12-01
tags: [memory, dream, kaizen]
---

- Breaking: manifest key `wiki` is now `memory` (default `.genba/memory`); the old key is refused, not ignored
- Layers: `knowledge/`, `notes/<topic>/`, `sessions/`; full station logs stay in `.genba-local/runs/`
- Prompts list `knowledge/` pages only and say when to search notes or open sessions
- New check in role guards and `genba doctor`: links, `title`, `summary`, and `sources` that must be repo files
- `kaizen` writes session summaries and notes, and creates or splits knowledge pages
- Moved pages into `knowledge/`; dropped PR sources already covered by a listed decision
- PR #67 source became its decision file; the PR #68 pitfall now cites `gh.ts`, its decision is not on `main`
- `.nitpick/entry.md` points interactive sessions at repo memory
