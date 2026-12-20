---
scope: genba
summary: Split built-in roles into builtin and suggest subfolders
why: Separate required system roles from suggested line roles under packages/cell/src/builtin/roles/
date: 2026-12-20
sources:
  - packages/cell/src/builtin/registry.ts
  - packages/cell/src/__tests__/memory-guidance.test.ts
  - .genba/memory/knowledge/memory-and-kaizen.md
---

- Move system roles (`mechanic`, `kaizen`, `rebaser`) to `packages/cell/src/builtin/roles/builtin/`
- Move suggested line roles (`planner`, `builder`, `doctor`) to `packages/cell/src/builtin/roles/suggest/`
- Update imports in `packages/cell/src/builtin/registry.ts`; `BUILTIN_ROLES` and `BuiltinRoleName` stay unchanged
- Update role path references in `packages/cell/src/__tests__/memory-guidance.test.ts` and `.genba/memory/knowledge/memory-and-kaizen.md`
