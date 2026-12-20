---
scope: genba
summary: Format herdr tab names as station:order-slug
why: Keep the station prefix visible when tab bars truncate long order slugs
date: 2026-12-20
sources:
  - packages/cell/src/runtime/station-operator.ts
  - packages/cell/src/__tests__/rebase-runtime.test.ts
  - apps/genba/src/__tests__/e2e.test.ts
---

- Change `pane.tab` in `station-operator.ts` from `${order.slug}:${stationId}` to `${stationId}:${order.slug}`.
- Update `rebase-runtime.test.ts` expectation to `rebase:${SLUG}` and `apps/genba/src/__tests__/e2e.test.ts` label assertions to `build:in-a-pane`, `audit:in-a-pane`, and `quality-gate:in-a-pane`.
- Leave `logs` tab naming, workspace naming in `packages/host/src/herdr-workspaces.ts`, and `packages/runners/src/herdr.ts` unchanged.
