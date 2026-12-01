---
scope: repo
summary: Remove delivered orders so orders import works again
why: A delivered order depended on a removed order file, so a fresh queue refused the whole import
---

- Removed delivered orders, merged as #34, #36 and #40
- `cli-pr-templates-handoff` drops `depends_on`, its parent is on `main`
- Order text points to the docs section instead of the removed parent order
