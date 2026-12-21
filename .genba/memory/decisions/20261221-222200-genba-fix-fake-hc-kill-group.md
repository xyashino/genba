---
scope: genba/e2e
summary: Signal process group in fake-hc kill stub
why: Detached genba __exec spawns child agent in same process group; killing only leader pid left crashed-cell runner alive
tags: [e2e, runners, herdr-core, testing]
---

- Update `hc kill` in `packages/cell/src/__tests__/support/fake-hc.ts` to signal `-term.pid` (process group) with fallback to `term.pid`
