---
title: Refactor factory procedure engine to schema-agnostic factory with compile-time output checks
line: standard
priority: medium
plan: factory-clean-architecture
---

## Objective

Decouple `packages/factory/src/application/core/procedure.ts` from Zod by introducing a schema-agnostic `ProcedureSchema` interface and `createProcedureFactory` builder, and enforce contract output types on procedure handlers at compile time.

## Context

- `packages/factory/src/application/core/procedure.ts` currently imports `ZodContract` from `@repo/contract-kit/types` and `withZodSchema` from `./schema/zod.ts`. Its `define()` helper erases the contract input/output types onto a non-generic `Procedure` type and allows handlers to return any `R extends ProcedureResponse` (`{ code: HttpStatus }`), catching wrong response shapes only at runtime.
- `packages/factory/src/application/core/schema/zod.ts` currently returns a higher-order function wrapping a handler instead of a `ProcedureSchema` object.
- 13 procedure files call `cliProcedure` or `cellProcedure`:
  - `packages/factory/src/application/procedures/orders/`: `list-orders`, `get-order`, `import-orders`, `cancel-order`, `sync-prs`
  - `packages/factory/src/application/procedures/factory/`: `health`, `shutdown`
  - `packages/factory/src/application/procedures/incidents/`: `list-incidents`, `resolve-incident`
  - `packages/factory/src/application/procedures/jobs/`: `complete-job`
  - `packages/factory/src/application/procedures/cells/`: `claim-job`, `track-runner`, `scale-cells`
- `packages/factory/src/adapters/hono/adapter.ts` reads `procedure.contract.in` and calls `procedure.execute(raw, transport)`.

## Target design and examples

### 1. Schema-agnostic procedure engine (`packages/factory/src/application/core/procedure.ts`)

```ts
export type ProcedureOutput = { code: number };

export interface ProcedureSchema<TIn, TOut extends ProcedureOutput> {
  parseInput(input: unknown): Promise<TIn> | TIn;
  parseOutput(output: TOut): Promise<TOut> | TOut;
}

export type AnyProcedureSchema = ProcedureSchema<unknown, ProcedureOutput>;

export type InferProcedureInput<TSchema> = TSchema extends {
  parseInput: (input: unknown) => infer R;
}
  ? Awaited<R>
  : never;

export type InferProcedureOutput<TSchema> = TSchema extends {
  parseOutput: (output: infer O) => unknown;
}
  ? O
  : never;

export interface Procedure<TSchema extends AnyProcedureSchema> {
  readonly access: Access;
  readonly schema: TSchema;
  execute: (
    rawInput: unknown,
    transport: TransportContext,
  ) => Promise<InferProcedureOutput<TSchema>>;
}

const createProcedureFactory = <
  TSchema extends AnyProcedureSchema,
  TCtx extends TransportContext = TransportContext,
>({
  access,
  schema,
  resolveContext,
}: {
  access: Access;
  schema: TSchema;
  resolveContext: (transport: TransportContext) => Promise<TCtx> | TCtx;
}) => {
  type TIn = InferProcedureInput<TSchema>;
  type TOut = InferProcedureOutput<TSchema>;
  return ({
    handler,
  }: {
    handler: (input: TIn, ctx: TCtx) => Promise<TOut> | TOut;
  }): Procedure<TSchema> => ({
    access,
    schema,
    execute: async (rawInput, transport) => {
      const ctx = await resolveContext(transport);
      const input = (await schema.parseInput(rawInput)) as TIn;
      const result = await handler(input, ctx);
      return (await schema.parseOutput(result)) as TOut;
    },
  });
};

export const cliProcedure = <TSchema extends AnyProcedureSchema>({
  schema,
}: {
  schema: TSchema;
}) =>
  createProcedureFactory<TSchema, AuthenticatedContext<'cli'>>({
    access: 'cli',
    schema,
    resolveContext: (transport) => authorize('cli', transport),
  });

export const cellProcedure = <TSchema extends AnyProcedureSchema>({
  schema,
}: {
  schema: TSchema;
}) =>
  createProcedureFactory<TSchema, AuthenticatedContext<'cell'>>({
    access: 'cell',
    schema,
    resolveContext: (transport) => authorize('cell', transport),
  });
```

### 2. Zod schema adapter (`packages/factory/src/application/core/schema/zod.ts`)

Return a `ZodProcedureSchema<TContract>` implementing `ProcedureSchema<ContractInput<TContract>, InferContractOut<TContract['out']>>` with `readonly contract: TContract`, `parseInput(rawInput)`, and `parseOutput(output)`:

```ts
export type InferContractOut<TOut extends Record<number, z.ZodType>> = Extract<
  { [K in keyof TOut]: z.output<TOut[K]> }[keyof TOut],
  { code: number }
>;

export interface ZodProcedureSchema<TContract extends ZodContract>
  extends ProcedureSchema<
    ContractInput<TContract>,
    InferContractOut<TContract['out']>
  > {
  readonly contract: TContract;
}

export const withZodSchema = <TContract extends ZodContract>(
  contract: TContract,
): ZodProcedureSchema<TContract> => ({
  contract,
  parseInput: (raw) => { /* parse params/query/body via contract.in, throw BadRequest on error */ },
  parseOutput: (output) => { /* validate output against contract.out[output.code], throw InternalServer on error */ },
});
```

### 3. Procedure call site (`packages/factory/src/application/procedures/**/*.procedure.ts`)

```ts
export const listOrdersProcedure = cliProcedure({
  schema: withZodSchema(listOrdersContract),
})({
  handler: ({ query }, ctx) => {
    // ...
    return { code: 200 as const, ...page, items };
  },
});
```

### 4. Minimal adapter update (`packages/factory/src/adapters/hono/adapter.ts`)

Update `honoAdapter` to read `procedure.schema.contract.in` instead of `procedure.contract.in` so the build stays green. Full generic Hono RPC typing is handled in the next order.

## Unchanged

- HTTP routes, status codes, JSON response bodies, and error messages (`BadRequest`, `Unauthorized`, `Forbidden`, `InternalServer`).
- Authentication and authorization rules (`authenticate`, `authorize` for `'cli'` and `'cell'`).
- All 13 procedure behaviours and contract definitions in `@repo/contracts`.

## Verify first

- Check `packages/factory/src/application/procedures/factory/health.procedure.ts` and every other procedure file to confirm none rely on `Procedure` being non-generic or access `procedure.contract` directly.
- Check `packages/factory/src/adapters/hono/adapter.ts` and `packages/factory/test/` for any direct calls to `withZodSchema` or `procedure.contract`.

## Out of scope

- Generic Hono `Handler` / `TypedResponse` RPC inference in `packages/factory/src/adapters/hono/adapter.ts` (next order).
- Moving `ProcedureSchema` or `withZodSchema` into `packages/contract-kit`.
- Moving files in `packages/factory/src/bootstrap/` or `application/orders/`.

## Done when

- [ ] `packages/factory/src/application/core/procedure.ts` has zero imports from `zod`, `@repo/contract-kit/types`, or `./schema/zod.ts`
- [ ] `withZodSchema` returns `ZodProcedureSchema<TContract>` with `contract`, `parseInput`, and `parseOutput`
- [ ] All 13 procedures use `cliProcedure({ schema: withZodSchema(...) })({ handler })` or `cellProcedure({ schema: withZodSchema(...) })({ handler })`
- [ ] TypeScript rejects a procedure handler returning an undeclared status code or wrong response shape (verified by a type test in `packages/factory`)
- [ ] Every item under Unchanged still holds
- [ ] Existing tests pass without edits to their assertions
- [ ] `bun run ci:verify` passes
- [ ] `bun run nitpick:check` passes
