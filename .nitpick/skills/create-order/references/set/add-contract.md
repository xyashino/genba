---
title: <Add shared contract for <feature>>
line: <line from .genba/lines/>
priority: high
---

## Objective

Define <contract name>, the shape that <consumer A> and <consumer B> share.

## Context

- <Verified path of the module the contract joins, e.g. `packages/<pkg>/src/<file>.ts`>
- <Verified existing types it reuses>

## Out of scope

- Consumers of the contract: the orders that depend on this one.

## Done when

- [ ] <contract name> is exported from `<path>` with <fields>
- [ ] Tests cover valid and rejected input through the public interface
- [ ] <repo test command> passes
- [ ] <repo type-check command> passes
