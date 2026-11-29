---
title: <Add <endpoint> using the shared contract>
line: <line from .genba/lines/>
priority: medium
depends_on: add-contract
---

## Objective

Expose <behaviour> over `<route or command>`, using the contract from `add-contract`.

## Context

- <Verified path of the route or command module>

## Out of scope

- UI that calls this endpoint: the order `add-ui`.

## Done when

- [ ] `<request>` returns `<response>` for <case>
- [ ] Tests cover success and rejected input through the public interface
- [ ] <repo test command> passes
- [ ] <repo type-check command> passes
