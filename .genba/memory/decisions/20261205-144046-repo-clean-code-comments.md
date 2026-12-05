---
scope: repo
summary: Remove restating and narration comments from source and tests
why: Coding rule 2 keeps only why-comments; restating comments repeat names and visible values
date: 2026-12-05
---

- Removes comment lines that restated a function name, signature, rule config or visible threshold values, plus narration markers and a changelog remark
  - Covers `apps/genba`, `packages/cell`, `packages/contracts`, `packages/factory`, `packages/host`, `packages/line`, `packages/nitpick`, `packages/contract-kit`, `packages/sqlite-kit` and `packages/eslint-config`
- Keeps why-comments, tooling directives and file headers
- Runtime code, exports, types, test assertions and fixture strings are unchanged
