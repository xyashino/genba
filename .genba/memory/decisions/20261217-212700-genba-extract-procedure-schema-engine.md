---
scope: genba/factory
summary: Decouple procedure engine from Zod with compile-time output checks
why: Enforce declared contract response shapes at compile time and isolate Zod behind ProcedureSchema
date: 2026-12-17
---

- Replace `define` in `procedure.ts` with schema-agnostic `ProcedureSchema`, `Procedure<TSchema>`, and `createProcedureFactory`
- Return `ZodProcedureSchema<TContract>` from `withZodSchema` with `contract`, `parseInput`, and `parseOutput`
- Update all 13 `cliProcedure` and `cellProcedure` definitions to pass `{ schema: withZodSchema(...) }` and `{ handler }`
- Update `honoAdapter` to read `procedure.schema.contract.in` generically over `TContract`
- Add compile-time and custom-schema tests in `packages/factory/test/core/procedure.test.ts`
