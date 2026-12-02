---
title: Edit GitHub PRs and issues with gh api
summary: Older gh releases fail on `gh pr edit` and `gh issue edit`
paths:
  - packages/cell/src/adapters/forge/gh.ts
sources:
  - packages/cell/src/adapters/forge/gh.ts
  - .genba/memory/decisions/20261129-104500-repo-fix-factory-stalls.md
verifiedAt: ab2abba
---
# Edit GitHub PRs and issues with gh api

Older `gh` releases query Projects (classic) in `gh pr edit` and `gh issue edit` and fail. Patch through `gh api` instead.
