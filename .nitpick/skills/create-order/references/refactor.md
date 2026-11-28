---
title: "<Refactor: what changes in structure>"
line: <line from .genba/lines/>
priority: medium
---

## Objective

<What structure changes and why, in 1-2 sentences.>

## Context

<Verified facts with paths: files, modules, callers.>

## Unchanged

- <Behaviour that must stay the same, e.g. public function signatures>
- <Outputs, CLI text, file formats, error messages>

## Verify first

<Claims not yet checked, as checks the builder runs before coding.>

## Out of scope

<What this order must not touch.>

## Done when

- [ ] Every item under Unchanged still holds
- [ ] Existing tests pass without edits to their assertions
- [ ] <repo test command> passes
- [ ] <repo lint command> passes
- [ ] <repo type-check command> passes
