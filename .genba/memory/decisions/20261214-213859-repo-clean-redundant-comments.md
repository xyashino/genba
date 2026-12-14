---
scope: repo
summary: Remove redundant comments across apps, packages, and scripts
why: Align source and test files with coding rule 2 by keeping only why-comments and tooling directives
date: 2026-12-14
---

- Audit JS/TS/shell comments in `apps/genba`, `packages/*`, and `scripts/` via TypeScript AST
- Drop restating JSDoc, file-header summaries, stale comments, and `Arrange`/`Act`/`Assert` markers across 58 files
- Preserve why-comments, invariants, platform workarounds, shebangs, and ESLint/`@ts-expect-error` directives
