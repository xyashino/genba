---
title: Make factory Hono adapter generic for end-to-end typed routes
line: standard
priority: medium
depends_on: factory-procedure-schema-engine
plan: factory-clean-architecture
---

## Objective

Make `packages/factory/src/adapters/hono/adapter.ts` generic over `Procedure<ZodProcedureSchema<...>>` and chain route mounts in `packages/factory/src/app.ts` so Hono preserves full request and response types end to end.

## Context

- After `factory-procedure-schema-engine`, every procedure has type `Procedure<ZodProcedureSchema<TContract>>` with `schema.contract` and typed `execute()` returning `Promise<InferProcedureOutput<TSchema>>`.
- `packages/factory/src/adapters/hono/types.ts` currently defines only `TransportRequest`, `CreateTransport`, and `AppEnv`.
- `packages/factory/src/adapters/hono/adapter.ts` currently returns an untyped `async (c: Context<AppEnv>) => c.json(response, response.code)`.
- `packages/factory/src/app.ts` calls `app.route(...)` as separate statements without chaining, discarding Hono's accumulated route type.

## Target design and examples

### 1. Hono adapter types (`packages/factory/src/adapters/hono/types.ts`)

Add contract-to-Hono input/output inference types:

```ts
import type { TypedResponse, ValidationTargets } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { InferInput } from 'hono/validator';
import type { z, ZodType } from 'zod';
import type {
  Procedure,
  TransportContext,
} from '../../application/core/procedure.ts';
import type { ZodProcedureSchema } from '../../application/core/schema/zod.ts';

type ContractInOf<C> = C extends { in: infer I } ? I : {};

type EdgeInput<In, K extends keyof ValidationTargets> = [In] extends [
  ValidationTargets[K],
]
  ? In
  : InferInput<In, K>;

type HonoInputOf<In> = {
  in: (In extends { params: infer P extends ZodType }
    ? { param: EdgeInput<z.input<P>, 'param'> }
    : Record<string, never>) &
    (In extends { query: infer Q extends ZodType }
      ? { query: EdgeInput<z.input<Q>, 'query'> }
      : Record<string, never>) &
    (In extends { body: infer B extends ZodType }
      ? { json: z.input<B> }
      : Record<string, never>);
  out: (In extends { params: infer P extends ZodType }
    ? { param: z.output<P> }
    : Record<string, never>) &
    (In extends { query: infer Q extends ZodType }
      ? { query: z.output<Q> }
      : Record<string, never>) &
    (In extends { body: infer B extends ZodType }
      ? { json: z.output<B> }
      : Record<string, never>);
};

export type ContractHonoInput<C> = HonoInputOf<ContractInOf<C>>;

export type ProcedureJsonResponse<TOut> = TOut extends {
  code: infer C extends number;
}
  ? TypedResponse<TOut, C & ContentfulStatusCode, 'json'>
  : never;

// Contracts are invariant in their out/in shapes, so only `any` admits every specific contract.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyZodProcedure = Procedure<ZodProcedureSchema<any>>;

export type SchemaOf<P> = P extends Procedure<infer S> ? S : never;
export type ContractOf<P> =
  SchemaOf<P> extends ZodProcedureSchema<infer C> ? C : never;
```

### 2. Generic `honoAdapter` (`packages/factory/src/adapters/hono/adapter.ts`)

```ts
function respond<T>(c: Context<AppEnv>, result: T): ProcedureJsonResponse<T>;
function respond(c: Context<AppEnv>, result: ProcedureOutput) {
  return c.json(result, result.code as ContentfulStatusCode);
}

export const honoAdapter = <TProcedure extends AnyZodProcedure>(
  procedure: TProcedure,
) => {
  type I = ContractHonoInput<ContractOf<TProcedure>>;
  type TOut = InferProcedureOutput<SchemaOf<TProcedure>>;

  const declared = procedure.schema.contract.in ?? {};

  const handler: Handler<
    AppEnv,
    string,
    I,
    Promise<ProcedureJsonResponse<TOut>>
  > = async (c) => {
    const result = await procedure.execute(
      {
        params: declared.params ? c.req.param() : {},
        query: declared.query ? c.req.query() : {},
        body: declared.body ? await readJson(c.req.raw) : undefined,
      },
      c.get('transport'),
    );
    return respond<TOut>(c, result);
  };

  return handler;
};
```

### 3. Chained route registration (`packages/factory/src/app.ts`)

Chain `.route(...)` calls inside `createApp` and export `export type FactoryApp = ReturnType<typeof createApp>;` so Hono preserves every mounted route in the returned app type.

## Unchanged

- Runtime HTTP behaviour: JSON parsing, `Content-Type` validation, empty-body handling, status codes, middleware order, and error handlers.
- Route paths in `packages/factory/src/adapters/hono/routes/*.route.ts` and `packages/factory/src/app.ts`.
- Public exports in `packages/factory/package.json` (`./start`, `./embedded`).

## Verify first

- Check `hono` version in `packages/factory` to confirm `TypedResponse`, `ValidationTargets`, `ContentfulStatusCode`, and `InferInput` from `hono/validator` match the installed Hono API.
- Check `packages/factory/src/adapters/hono/routes/*.route.ts` to confirm all route files already chain `.get(...)` / `.post(...)` calls.

## Out of scope

- Migrating `apps/genba` CLI HTTP client to Hono `hc<FactoryApp>`.
- Changing `packages/factory/src/adapters/hono/routes/events.route.ts` SSE streaming behaviour.

## Done when

- [ ] `honoAdapter` is generic over `AnyZodProcedure` and returns a typed `Handler<AppEnv, string, I, Promise<ProcedureJsonResponse<TOut>>>`
- [ ] `packages/factory/src/app.ts` chains `.route(...)` calls and exports `FactoryApp`
- [ ] A type test verifies `honoAdapter(procedure)` infers the contract's `json`/`query`/`param` input and `TypedResponse` output
- [ ] Every item under Unchanged still holds
- [ ] Existing tests pass without edits to their assertions
- [ ] `bun run ci:verify` passes
- [ ] `bun run nitpick:check` passes
