---
title: Format herdr tab names as station:order-slug
line: fast
priority: low
---

## Objective

Reverse `herdr` tab labels from `<order-slug>:<stationId>` to `<stationId>:<order-slug>` (for example `build:clear-herdr-pane-on-start`) so the station prefix stays visible when tab bars truncate long names.

## Context

- `packages/cell/src/runtime/station-operator.ts` (line 397) sets:
  `tab: \`${job.assignment.order.slug}:${stationId}\``
- `packages/cell/src/__tests__/rebase-runtime.test.ts` (line 319) asserts:
  `pane: expect.objectContaining({ tab: \`${SLUG}:rebase\` })`

## Requirements

- In `packages/cell/src/runtime/station-operator.ts` (line 397), change the tab label to:
  `tab: \`${stationId}:${job.assignment.order.slug}\``
- In `packages/cell/src/__tests__/rebase-runtime.test.ts` (line 319), update the expected tab label to `` `rebase:${SLUG}` ``.

## Out of scope

- Changing `logs` tab naming or workspace naming in `packages/host/src/herdr-workspaces.ts`.
- Changing `packages/runners/src/herdr.ts`.

## Done when

- [ ] `packages/cell/src/runtime/station-operator.ts` formats `pane.tab` as `${stationId}:${job.assignment.order.slug}`.
- [ ] `packages/cell/src/__tests__/rebase-runtime.test.ts` asserts `rebase:${SLUG}`.
- [ ] `bun run ci:verify` passes.
- [ ] `bun run nitpick:check` passes.
