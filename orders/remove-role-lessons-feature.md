---
title: Remove role lessons feature in favor of repo memory
line: standard
priority: medium
---

## Objective

Remove the `.genba/lessons/` directory and the `lessons` role-prompt input across `packages/cell`, `.genba/roles/`, docs, tests, and `.nitpick/skills/` so repo memory (`.genba/memory/`) is the single source of recurring guidance.

## Context

- `.genba/lessons/builder.md` is the only file in `.genba/lessons/`, and its 3 bullets are already mirrored in `.genba/memory/knowledge/boundaries-and-tooling.md`.
- `packages/cell/src/runtime/station-operator.ts` defines `readAll` (line 155) solely for the `lessons` input (line 184: `lessons: () => readAll(job, workspace, [\`.genba/lessons/${roleName}.md\`])`).
- Role templates declaring `lessons: string` and/or `## Lessons` / `{{lessons}}`:
  - `.genba/roles/builder.md`
  - `.genba/roles/planner.md`
  - `packages/cell/src/builtin/roles/builder/ROLE.md`
  - `packages/cell/src/builtin/roles/planner/ROLE.md`
  - `packages/cell/src/builtin/roles/kaizen/ROLE.md`
- Tests referencing `lessons`: `apps/genba/src/__tests__/builtin-roles.test.ts`, `packages/cell/src/__tests__/role.test.ts`.
- Docs and skills referencing `lessons`: `docs/lines-and-roles.md`, `.nitpick/skills/improve-factory/SKILL.md` (synced to `.agents/` via `bun run nitpick:sync`).

## Requirements

- Delete `.genba/lessons/builder.md` (and remove the empty `.genba/lessons/` directory).
- Remove `lessons` from the input map in `packages/cell/src/runtime/station-operator.ts`, and remove `readAll` (and any imports that become unused).
- Remove `lessons: string` from frontmatter and the `## Lessons` / `{{lessons}}` section from `.genba/roles/builder.md`, `.genba/roles/planner.md`, `packages/cell/src/builtin/roles/builder/ROLE.md`, `packages/cell/src/builtin/roles/planner/ROLE.md`, and `packages/cell/src/builtin/roles/kaizen/ROLE.md`.
- Update `apps/genba/src/__tests__/builtin-roles.test.ts` and `packages/cell/src/__tests__/role.test.ts` so they no longer declare or pass `lessons`.
- Remove `lessons` documentation from `docs/lines-and-roles.md`.
- Update `.nitpick/skills/improve-factory/SKILL.md` to direct repeated mistakes to `.genba/memory/` (via `genba dream`) instead of `.genba/lessons/builder.md`, and remove `lessons` from the live-fix note.
- Run `bun run nitpick:sync` so generated files under `.agents/` match `.nitpick/`.

## Unchanged

- Repo memory (`.genba/memory/`) ranking and footer injection in `packages/cell/src/runtime/prompt.ts`.
- All other station operator inputs (`order`, `checks`, `feedback`, `diff`, `gateOutput`, `operatorCommand`).
- Station execution, guards, and delivery behaviour.

## Verify first

- Check `packages/cell/src/runtime/station-operator.ts` for any helper or import used only by `readAll`.
- Run `git grep -ni lesson -- . ':!.genba/memory/**' ':!orders/**'` before finishing to confirm no stray references remain outside `.genba/memory/` and `orders/`.

## Open decisions

- `.genba/memory/notes/testing/no-runner-clis-in-ci.md` cites `.genba/lessons/builder.md` in `sources:`, and `.genba/memory/knowledge/boundaries-and-tooling.md` mentions it in prose. Default: leave `.genba/memory/` untouched per `AGENTS.md` (only `genba dream` edits repo memory) and let `genba dream` refresh those references after this order merges.

## Out of scope

- Editing `.genba/memory/knowledge/` or `.genba/memory/notes/`.
- Changing `.genba/memory/` injection or `kaizen` role behaviour.

## Done when

- [ ] `.genba/lessons/` no longer exists.
- [ ] `git grep -ni lesson -- . ':!.genba/memory/**' ':!orders/**'` returns no matches.
- [ ] `bun run nitpick:sync` has been run and `bun run nitpick:check` passes.
- [ ] `bun run ci:verify` passes.
