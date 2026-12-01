---
scope: nitpick
summary: Replace create-todo skill with create-order skill
why: create-todo targeted the old factory (sf, todos/, todo:lint); orders must match Genba's order parser
date: 2026-11-28
---

- Delete `.nitpick/skills/create-todo/`; add `.nitpick/skills/create-order/` with `SKILL.md` and `references/` (feature, bugfix, refactor, chore, `set/` multi-order chain)
- `.nitpick/config.ts`: `create-todo` entry replaced by `create-order`
- `.nitpick/entry.md`: `todos/` task specs replaced by `orders/` work orders
- `packages/line/src/__tests__/order-templates.test.ts` parses every template with `parseOrderMarkdown` and resolves `set/` with `resolveOrderDag`
- `packages/line/turbo.json` adds `.nitpick/skills/create-order/**` to `test` inputs so template edits bust the test cache
- No parser, import or CLI change; `orders/cli-orders-import.md` still pending
