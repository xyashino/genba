---
scope: genba/factory
summary: Make Hono adapter generic and chain app routes for typed RPC
why: Preserve end-to-end request and TypedResponse types from procedure contracts through FactoryApp
date: 2026-12-17
---

- Add `ContractHonoInput`, `ProcedureJsonResponse`, `AnyZodProcedure`, `SchemaOf`, and `ContractOf` in `packages/factory/src/adapters/hono/types.ts`
- Make `honoAdapter` generic over `AnyZodProcedure` returning `Handler<AppEnv, string, I, Promise<ProcedureJsonResponse<TOut>>>`
- Chain `.route(...)` mounts in `packages/factory/src/app.ts` and export `FactoryApp`
- Add `hono/client` and `expectTypeOf` type tests in `packages/factory/test/core/hono-adapter.test.ts`
