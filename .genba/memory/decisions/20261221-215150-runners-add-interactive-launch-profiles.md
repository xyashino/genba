---
scope: runners
summary: Add prompt-less interactive launch and terminal profiles to runners
why: Support herdr-core template commands with POSIX shell quoting and readiness profiles
date: 2026-12-21
tags: [runners, interactive, herdr-core]
---

- Extend `RunnerCatalogPort` with `interactiveLaunch(name, options)` returning `command`, `args`, `shellCommand`, and optional `terminal` profile.
- Extend `RunnerAdapter` with optional `buildInteractiveLaunch` and `terminalProfile`.
- Add POSIX `sh` argument quoting in `catalog.ts` that leaves safe tokens unquoted and single-quotes everything else.
- Implement `buildInteractiveLaunch` on all six adapters without embedding prompts or headless-only subcommands.
- Omit `terminalProfile` for `claude` (native OSC 7501 in installed v2.1.336) and set `{ ready: 'quiet' }` on the other five adapters.
- Default `permission` to `'write'` and return `undefined` for unknown runners or adapters lacking `buildInteractiveLaunch`.
- Add `interactiveLaunch: () => undefined` to full `RunnerCatalogPort` fakes in `packages/cell` tests.
