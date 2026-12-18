---
scope: genba/factory
summary: Extract factory composition root into bootstrap/transport.ts
why: Keep adapters/hono/ purely HTTP and remove duplicated runtime wiring from start.ts and embedded.ts
date: 2026-12-17
---

- Add `packages/factory/src/bootstrap/transport.ts` exporting `TransportDeps`, `FactoryRuntimeOptions`, `createTransport`, and `createFactoryCore`
- Update `packages/factory/src/start.ts` and `packages/factory/src/embedded.ts` to use `createFactoryCore` and `createTransport`
- Update `packages/factory/test/support/test-app.ts` to import `createTransport` from `../../src/bootstrap/transport.ts`
- Delete `packages/factory/src/adapters/hono/transport.ts`
