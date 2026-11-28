---
title: <Add <screen> showing <data>>
line: <line from .genba/lines/>
priority: medium
depends_on: add-contract
---

## Objective

Show <data or action> on <screen>, using the contract from `add-contract`.

## Context

- <Verified path of the screen or component>

## Out of scope

- Backend behaviour: the order `add-api`.

## Done when

- [ ] <screen> shows <observable state> for <case>
- [ ] Tests cover the screen through the public interface, backend mocked as the repo's rules require
- [ ] <repo test command> passes
- [ ] <repo lint command> passes
