---
title: Extract factory composition root into bootstrap/transport.ts
line: standard
priority: medium
depends_on: factory-typed-hono-adapter
plan: factory-clean-architecture
---

## Objective

Move transport dependency assembly out of `packages/factory/src/adapters/hono/transport.ts`, `start.ts`, and `embedded.ts` into a dedicated `packages/factory/src/bootstrap/transport.ts` composition root so `adapters/hono/` stays purely HTTP and entrypoints stay thin.

## Context

- `packages/factory/src/adapters/hono/transport.ts` currently defines `TransportDeps` and `createTransport` inside the Hono adapter folder.
- `packages/factory/src/start.ts` and `packages/factory/src/embedded.ts` both duplicate creation of `createSqliteStore`, `createEventBus`, `createSystemClock`, `newId`, `createLineLoader`, and `createTransport`.
- `packages/factory/test/support/test-app.ts` imports `createTransport` from `../../src/adapters/hono/transport.ts`.

## Target design and examples

### Composition root (`packages/factory/src/bootstrap/transport.ts`)

Centralize shared factory transport wiring in `src/bootstrap/transport.ts`:

```ts
import { randomBytes } from 'node:crypto';
import { createSystemClock } from '@repo/host/process/system-clock';
import { createEventBus } from '../adapters/memory/event-bus.adapter.ts';
import { createSqliteStore } from '../adapters/sqlite/store.ts';
import type { CreateTransport } from '../adapters/hono/types.ts';
import type { Supervisor } from '../application/cells/supervisor.ts';
import type { FactoryContext } from '../application/core/context.ts';
import { createLineLoader } from '../application/core/lines.ts';
import type { TransportContext } from '../application/core/procedure.ts';
import type { AuthPort } from '../application/ports/auth.port.ts';
import { ID_BYTES } from '../config.ts';

export type TransportDeps = Omit<TransportContext, 'bearer' | 'signal'>;

export const createTransport =
  (deps: TransportDeps): CreateTransport =>
  ({ bearer, signal }) => ({ ...deps, bearer, signal });

export type FactoryRuntimeOptions = {
  dbPath: string;
  readRepo: (path: string) => string | undefined;
};

export const createFactoryCore = ({
  dbPath,
  readRepo,
}: FactoryRuntimeOptions) => {
  const store = createSqliteStore(dbPath);
  const events = createEventBus();
  const context: FactoryContext = {
    store,
    clock: createSystemClock(),
    newId: (prefix) => `${prefix}-${randomBytes(ID_BYTES).toString('hex')}`,
    publish: events.publish,
    lineOf: createLineLoader(readRepo),
  };
  return { store, events, context };
};
```

- `packages/factory/src/start.ts` calls `createFactoryCore({ dbPath: join(dataDir, DB_FILE), readRepo })`, builds `supervisor` and `createTokenAuth`, and passes `createTransport(...)` to `createApp(...)`.
- `packages/factory/src/embedded.ts` calls `createFactoryCore({ dbPath: ':memory:', readRepo })`, wires `noFleet` and in-memory auth, and passes `createTransport(...)` to `createApp(...)`.
- Delete `packages/factory/src/adapters/hono/transport.ts` and update `packages/factory/test/support/test-app.ts` to import `createTransport` from `../../src/bootstrap/transport.ts`.

## Unchanged

- Daemon startup, PID lock, token file handling, reconciliation timer, and shutdown behaviour in `packages/factory/src/start.ts`.
- Embedded `:memory:` SQLite, `fetch`, `order`, `jobsOf`, `homes`, and `close` API in `packages/factory/src/embedded.ts`.
- Public package exports in `packages/factory/package.json` (`./start`, `./embedded`).

## Verify first

- Run `rg "adapters/hono/transport" packages/ apps/` to confirm every caller before deleting `packages/factory/src/adapters/hono/transport.ts`.
- Inspect `packages/factory/test/support/test-app.ts` to see whether it only needs `createTransport` or can also use `createFactoryCore`.

## Out of scope

- Changing `packages/factory/src/app.ts` middleware or route definitions.
- Refactoring `supervisor.ts` or `cell-homes.ts` internals.

## Done when

- [ ] `packages/factory/src/bootstrap/transport.ts` owns `createTransport`, `TransportDeps`, and `createFactoryCore`
- [ ] `packages/factory/src/adapters/hono/transport.ts` is removed
- [ ] `packages/factory/src/start.ts` and `packages/factory/src/embedded.ts` use `bootstrap/transport.ts` without duplicating store/event-bus/clock/line-loader setup
- [ ] `packages/factory/test/support/test-app.ts` imports `createTransport` from `bootstrap/transport.ts`
- [ ] Every item under Unchanged still holds
- [ ] Existing tests pass without edits to their assertions
- [ ] `bun run ci:verify` passes
- [ ] `bun run nitpick:check` passes
