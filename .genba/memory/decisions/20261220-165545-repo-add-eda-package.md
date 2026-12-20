---
scope: repo
summary: Add @repo/eda RxJS package and factory outbox order
why: Give genba lines a self-contained runtime-agnostic EDA helper without external repo access
date: 2026-12-20
tags: [eda, rxjs, factory, outbox]
---

- Add `packages/eda` (`@repo/eda`) matching `@repo/contract-kit` layout and client-safe lint walls.
- Pin `rxjs: 7.8.2` in root workspace catalog and link via `catalog:`.
- Implement `createEda` with `TRIGGER`/`TASK`/`FACT`/`EFFECT` types, UTC `occurredAt`, `onError` stream isolation, `createForwardErrorAs`, and `destroy`.
- Add `orders/factory-events-outbox-and-eda-bus.md` specifying SQLite `events` outbox, `@repo/eda` factory adapter, and SSE replay.
