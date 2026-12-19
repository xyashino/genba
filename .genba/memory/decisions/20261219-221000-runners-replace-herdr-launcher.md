---
scope: runners/herdr
summary: Replace bash herdr launcher with Bun-native __exec runner
why: POSIX bash and env -i fail on Windows; JSON spec + genba __exec works across Linux, macOS, Windows
tags: [runners, herdr, cross-platform]
---

- Add `packages/runners/src/pane-exec.ts` with Zod spec schema and `runPaneSpec`
  - Unlink spec JSON before spawning child, write `pidFile`, isolate `env`, write `exitFile`
- Add hidden `__exec <specPath>` verb in `apps/genba/src/bin.ts` and `@repo/runners` dep
- Update `createHerdrRunner` to write `0o600` JSON spec and invoke `execCommand` with OS-appropriate quoting
- Wire `[...selfCommand(), '__exec']` in `packages/cell/src/runtime/deps.ts`
