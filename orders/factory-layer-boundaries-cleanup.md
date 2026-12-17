---
title: Clean up factory application/domain layers and tighten ESLint boundaries
line: standard
priority: medium
depends_on: factory-bootstrap-composition-root
plan: factory-clean-architecture
---

## Objective

Align `packages/factory/src/application/` to a predictable four-folder layout (`core/`, `ports/`, `services/`, `procedures/`), move pure zero-IO helpers into `packages/factory/src/domain/`, and enforce the schema-agnostic procedure boundary and composition-root rules in `packages/factory/eslint.config.mjs`.

## Context

- `packages/factory/src/application/` currently mixes `cells/` (`cell-homes.ts`, `supervisor.ts`) and `orders/` (`apply-decision.ts`, `cancel-queued-descendants.ts`, `requeue-job.ts`, `settle-job.ts`, `waiting-on.ts`) alongside `core/`, `ports/`, and `procedures/`.
- `packages/factory/src/application/orders/waiting-on.ts` is pure (uses only `isParentReady` from `domain/schedule.ts` and type imports) and does no I/O.
- `packages/factory/eslint.config.mjs` currently enforces walls for `src/domain/**`, `src/application/**`, and `src/db/**`, but does not prevent `src/application/core/procedure.ts` from importing `zod` or prevent arbitrary root files from importing concrete adapters.

## Target design and examples

### 1. Layer layout under `packages/factory/src/`

- `domain/`: pure business logic and types, zero I/O. Move `waiting-on.ts` here (and any other pure helper found under `application/orders/`).
- `application/core/`: `procedure.ts`, `error-handling.ts`, `context.ts`, `lines.ts`, `paginate.ts`, `schema/zod.ts`.
- `application/ports/`: port interfaces only.
- `application/services/`: stateful application helpers moved from `application/orders/` (`apply-decision.ts`, `cancel-queued-descendants.ts`, `requeue-job.ts`, `settle-job.ts`) and `application/cells/` (`cell-homes.ts`, `supervisor.ts`) — e.g. `application/services/orders/` and `application/services/cells/`.
- `application/procedures/`: procedure definitions grouped by feature (`orders/`, `factory/`, `incidents/`, `jobs/`, `cells/`).
- `bootstrap/`: composition root (`transport.ts`).
- `adapters/`: Hono, SQLite, memory, auth adapters.

### 2. ESLint boundary additions (`packages/factory/eslint.config.mjs`)

Add a rule block preventing `procedure.ts` from coupling back to Zod or schema adapters:

```js
{
  files: ['src/application/core/procedure.ts'],
  rules: restricted([
    GENBA,
    HTTP,
    ADAPTERS,
    {
      group: ['zod', 'zod/*', './schema/**'],
      message: 'The procedure engine stays schema-agnostic; keep Zod in core/schema/.',
    },
  ]),
},
```

Verify `src/domain/**/*.ts` still forbids `drizzle-orm`, `bun:sqlite`, `node:*`, `@repo/host/**`, `**/db/**`, `**/application/**`, `**/adapters/**`, and `hono`.

## Unchanged

- All runtime behaviour, HTTP API contracts, scheduling logic, and cell supervision.
- Public exports in `packages/factory/package.json` (`./start`, `./embedded`).

## Verify first

- Inspect `packages/factory/src/application/orders/waiting-on.ts` to confirm its `StoredOrder` type dependency can be narrowed to `{ status: OrderStatus; parentSlug: string | null; slug: string }` (or a domain type) so moving it to `src/domain/` does not violate the `domain` -> `application` ESLint wall.
- Inspect the other 4 files in `packages/factory/src/application/orders/` to confirm whether any others are pure enough for `src/domain/` versus stateful for `src/application/services/orders/`.
- Check `packages/factory/test/` for any direct imports of `src/application/orders/*` or `src/application/cells/*` and update import paths cleanly.

## Open decisions

- Subfolders under `application/services/` | default taken: keep `application/services/orders/` and `application/services/cells/` rather than flattening all 6 files into one folder.

## Out of scope

- Extracting `ProcedureSchema` / `withZodSchema` into `packages/contract-kit`.
- Refactoring `packages/cell` or `apps/genba` directory layouts.

## Done when

- [ ] `waiting-on.ts` lives in `packages/factory/src/domain/` with no `application/` imports
- [ ] `packages/factory/src/application/` contains only `core/`, `ports/`, `services/`, and `procedures/`
- [ ] `packages/factory/eslint.config.mjs` forbids `zod` and `./schema/**` in `src/application/core/procedure.ts`
- [ ] Every item under Unchanged still holds
- [ ] Existing tests pass without edits to their assertions
- [ ] `bun run ci:verify` passes
- [ ] `bun run nitpick:check` passes
