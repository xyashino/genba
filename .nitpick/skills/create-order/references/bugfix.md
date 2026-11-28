---
title: "<Fix: short symptom>"
line: <line from .genba/lines/>
priority: high
---

## Objective

Fix <symptom> so that <expected outcome>.

## Context

<Verified facts with paths: where the bug lives, what calls it.>

## Reproduction

<Exact steps or command that show the bug: input, environment, branch.>

## Expected

<Observable result after the fix.>

## Actual

<Observed result today, copied exactly: error text, output, status.>

## Verify first

<Claims not yet checked, as checks the builder runs before coding.>

## Out of scope

<What this order must not touch.>

## Done when

- [ ] Reproduction gives the Expected result
- [ ] Regression test fails before the fix and passes after, through the public interface
- [ ] <repo test command> passes
- [ ] <repo lint command> passes
- [ ] <repo type-check command> passes
