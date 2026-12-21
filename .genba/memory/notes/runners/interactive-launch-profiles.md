---
title: Interactive launch profiles and POSIX quoting
summary: Prompt-less RunnerCatalogPort.interactiveLaunch omits terminalProfile for claude (native OSC 7501) and sets ready quiet for the other 5 adapters
paths:
  - packages/runners/src/catalog.ts
  - packages/runners/src/runner.port.ts
  - packages/runners/src/runner.ts
  - packages/runners/src/claude.ts
  - packages/runners/src/antigravity.ts
  - packages/runners/src/codex.ts
  - packages/runners/src/cursor.ts
  - packages/runners/src/opencode.ts
  - packages/runners/src/copilot.ts
sources:
  - packages/runners/src/catalog.ts
  - packages/runners/src/runner.port.ts
  - packages/runners/src/runner.ts
  - packages/runners/src/claude.ts
  - packages/runners/src/antigravity.ts
  - packages/runners/src/codex.ts
  - packages/runners/src/cursor.ts
  - packages/runners/src/opencode.ts
  - packages/runners/src/copilot.ts
  - .genba/memory/decisions/20261221-215150-runners-add-interactive-launch-profiles.md
verifiedAt: 7978ce8
---

# Interactive launch profiles and POSIX quoting

`RunnerCatalogPort.interactiveLaunch(name, options?)` returns `{ command, args, shellCommand, terminal? }` for prompt-less interactive `herdr-core` launches.

- Defaults `permission` to `'write'`. Returns `undefined` for unknown runners or adapters lacking `buildInteractiveLaunch`.
- `shellCommand` leaves `/^[A-Za-z0-9_./:@=+-]+$/` unquoted and single-quotes everything else (including empty strings and Cursor's `[context=1m]` suffixes), escaping `'` as `'\''`.
- `terminalProfile`: omitted for `claude` (native OSC 7501); `{ ready: 'quiet' }` for `codex`, `cursor`, `antigravity`, `opencode`, and `copilot`.
- Full `RunnerCatalogPort` test fakes (e.g. in `packages/cell/src/__tests__/`) must implement `interactiveLaunch`.
