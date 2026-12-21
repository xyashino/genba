---
scope: genba
summary: Add pure herdr-core template compiler and probes exports
why: Share deterministic template compilation with CLI without importing cell internals
date: 2026-12-21
sources:
  - packages/cell/src/domain/herdr-template.ts
  - packages/cell/src/probes.ts
  - packages/cell/src/__tests__/herdr-template.test.ts
---

- Add pure `packages/cell/src/domain/herdr-template.ts` with zero IO.
  - Emit literal single-line `---` headers with no YAML quoting, optional terminal profile keys, and `generated_by`/`genba_project`/`genba_role`/`genba_line` ownership markers.
  - Render declared `role.prompt.input` keys with ad-hoc defaults, append `## Ad-Hoc Mode` and `## Repo Guidance`, and warn on any leftover `{{...}}` placeholders.
  - Add `sanitizeTemplateName` (lowercase `[a-z0-9-]`, collapsed hyphens, 64-char cap, throws when empty) and `parseHerdrTemplateMeta` (returns `null` without valid `---` fences).
- Export compiler helpers, types, `BUILTIN_ROLES`, `parseRole`, `guidanceOf`, and `resolveGuidance` from `@repo/cell/probes`.
- Keep built-in role prose intact and override `operatorCommand` for ad-hoc mode instead of regex-stripping headings.
