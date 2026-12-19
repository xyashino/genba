---
scope: genba
summary: Support optional conventional commit type for order branches
why: Match repo <type>/<slug> branch naming without breaking existing genba/<slug> orders
date: 2026-12-19
sources:
  - packages/contracts/src/enums.ts
  - packages/line/src/branch.ts
  - packages/line/src/order.ts
  - packages/factory/src/db/migrations/0005_order_type.sql
  - apps/genba/src/cli/services/cleaner.ts
  - .nitpick/skills/create-order/SKILL.md
---

- Added `ORDER_TYPES`, `orderTypeSchema`, and `OrderType` in `packages/contracts/src/enums.ts` matching rich-commit types.
- Added optional `type` to `frontmatterSchema`, `ParsedOrder`, `workOrderSchema`, and `importOrdersContract`, defaulting to `null`.
- Persisted nullable `orders.type` in `packages/factory` via SQLite migration `0005_order_type`.
- Extended `orderBranchOf(slug, type?)` to return `<type>/<slug>` when set and `genba/<slug>` when omitted or `null`.
- Added `ORDER_BRANCH_PREFIXES` and `parseOrderBranch` in `packages/line/src/branch.ts`.
- Propagated `order.type` to worktree, local-run, standalone main, and `parentBranchOf` stacking.
- Updated `cleaner.ts` and `clean.ts` to scan all order branch prefixes and require a worktree or run before deleting non-`genba/` branches.
- Updated `.nitpick/skills/create-order/SKILL.md` and synced generated files with `bun run nitpick:sync`.
