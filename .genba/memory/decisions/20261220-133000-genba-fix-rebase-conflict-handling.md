---
scope: genba
summary: Handle conflicted memory frontmatter and rebase base branch
why: Prevent YAML parse errors from blocking rebase agent and stop HTTP 422 when updating PRs
date: 2026-12-20
tags: [rebase, memory, forge]
---

- Catch YAML parse errors in `parseFrontmatter` in `packages/line/src/memory.ts` and return `null`, so conflicted memory pages do not crash the rebase station before the rebaser runs.
- Pass `info.baseBranch` (e.g. `main`) instead of `origin/main` as `baseRef` in `apps/genba/src/standalone/rebase.ts`, so GitHub PR updates do not fail with HTTP 422.
