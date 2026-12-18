---
scope: genba
summary: Reconcile configurable forge markers with extracted runners
why: The merge must keep the feature's forge integration and main's runners package in sync
date: 2026-12-18
tags: [forge, runners, merge]
---

- Keep Cell's `@repo/forge` adapter configured with Genba markers.
- Use `@repo/runners` for the Cell catalog and runner types.
- Update architecture guidance to reflect both package boundaries.
