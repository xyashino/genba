---
scope: genba
summary: Refactor apps/genba CLI router, services, ports, and error handling
why: Eliminate cross-command coupling, contract drift, direct node:fs leaks, and sequential I/O bottlenecks
date: 2026-12-14
---

- Extract shared `cli/services/` (`concurrency`, `factory-queries`, `orders-reader`, `timeline-reader`, `doctor-probes`, `cleaner`)
- Replace global `parseArgs` and `route()` switch in `cli/main.ts` with per-command `defineCommand` specs and `deps.out`/`deps.err`
- Align `daemon-link.ts` with `healthContract.out[200]` and `PortConflictError`, and validate `operator/main.ts` replies with Zod
- Abstract `realpath`, `isTTY`, `onSignal`, and `installBinary` behind `CliDeps`, and parallelize `doctor`, `clean`, and `sync` I/O
- Fix `ensureDaemon` port-conflict swallowing, `timelineReader` missing `.genba-local/cells` guard, and `runRun` `SIGINT` handling
- Add conventional branch naming rule (`<type>/<slug>`) to `.nitpick/rules/git.md` and `create-pr` skill
