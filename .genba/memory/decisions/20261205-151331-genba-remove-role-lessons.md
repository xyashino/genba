---
scope: genba/cell
summary: Remove role lessons in favor of repo memory
why: Repo memory in .genba/memory is the single source of recurring guidance; role lessons duplicated it
date: 2026-12-05
---

- Delete `.genba/lessons/` and the `lessons` input of every runtime role
  - `station-operator.ts` drops `readAll` and the `lessons` input
  - Built-in and repo `builder`, `planner` and `kaizen` ROLE.md lose the `## Lessons` section
- `improve-factory` directs repeated mistakes to `genba dream` (`.genba/memory/`)
