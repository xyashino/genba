---
title: Simplify nitpick rules to one markdown file per group
line: standard
priority: medium
---

## Objective

Replace the 22 per-rule micro-files under `.nitpick/rules/<group>/` with one markdown file per rule group (`.nitpick/rules/<group>.md`) so `.nitpick/rules/` mirrors `.agents/rules/` 1:1, and switch `.genba/roles/builder.md` and `.genba/roles/doctor.md` to `rules: ['*']` so no rule file is silently omitted during factory runs.

## Context

- `.nitpick/rules/` currently has 22 small `.md` files across 7 subfolders (`coding/`, `general/`, `git/`, `orders/`, `security/`, `testing/`, `typescript/`), many 11-50 bytes long, each manually registered in `.nitpick/config.ts` via `md('A', '<group>/<rule-id>')` (`inline: true`).
- `packages/nitpick/src/docs.ts` stitches `inline: true` entries back into 7 flat group files in `.agents/rules/` (`coding.md`, `general.md`, `git.md`, `orders.md`, `security.md`, `testing.md`, `typescript.md`), alongside 3 standalone programmatic rule files (`decision-log.md`, `rich-commit.md`, `msw-backend-mocks.md`).
- `packages/nitpick/src/config.ts` types `Config['rules']` as `Record<string, Record<string, RuleUnit>>`.
- `.genba/roles/builder.md` and `.genba/roles/doctor.md` hardcode `rules: [coding, general, git, security, testing, typescript, decision-log, rich-commit]`, which already drifted and omits `orders` and `msw-backend-mocks`.
- `packages/cell/src/domain/role.ts` already supports `rules: ['*']` (glob `**` under the configured rules directory).

## Requirements

- Extend `packages/nitpick/src/config.ts` and `packages/nitpick/src/docs.ts` so a rule group can load its prose rules from a single markdown file (e.g. `.nitpick/rules/<group>.md`) while keeping programmatic `RuleUnit` checks (`decision-log`, `rich-commit`, `msw-backend-mocks`) and `nitpick:check` working.
- Consolidate the plain markdown rules in `.nitpick/rules/` into one file per group:
  - `.nitpick/rules/coding.md`
  - `.nitpick/rules/general.md`
  - `.nitpick/rules/git.md`
  - `.nitpick/rules/orders.md`
  - `.nitpick/rules/security.md`
  - `.nitpick/rules/testing.md`
  - `.nitpick/rules/typescript.md`
- Move `.nitpick/rules/testing/msw-backend-mocks.md` to `.nitpick/rules/msw-backend-mocks.md` and remove the now-empty `.nitpick/rules/<group>/` subfolders.
- Preserve every existing rule's text, AODI importance tag (`(A)`, `(I)`, `(O)`, `(D)`), and `{{ref:...}}` links.
- In `.nitpick/rules/coding.md`, sharpen the minimal-comments rule with one concrete Keep example (non-obvious constraint or workaround) and one Avoid example (JSDoc or comment restating what the signature/code already says).
- Update `.nitpick/config.ts` to remove the repetitive per-rule `md(...)` entries.
- Update `.genba/roles/builder.md` and `.genba/roles/doctor.md` to declare `rules: ['*']`.
- Build `@repo/nitpick` and run `bun run nitpick:sync` so `.agents/`, `AGENTS.md`, and `CLAUDE.md` stay in sync.

## Unchanged

- All programmatic checks (`decision-log`, `rich-commit`, `msw-backend-mocks`) enforce the exact same constraints via `bun run nitpick:check`.
- Existing `Record<string, RuleUnit>` config shape continues to work so existing tests in `packages/nitpick/src/__tests__/` remain valid.
- Generated `.agents/rules/*.md` files still receive `trigger` frontmatter when `triggers: true` is set, and `AGENTS.md` / `CLAUDE.md` still list every rule group and standalone rule.

## Open decisions

- Group markdown config API in `packages/nitpick`: default is supporting a group-level file source alongside optional programmatic `RuleUnit` entries (without breaking the existing per-rule `Record<string, RuleUnit>` format).
- Standalone programmatic rule docs (`decision-log.md`, `rich-commit.md`, `msw-backend-mocks.md`): default is keeping them as standalone `.agents/rules/<id>.md` files linked from their group file.

## Out of scope

- Changing how `packages/cell` builds `prompt.md` (`prompt.ts` / `station-operator.ts`).
- Changing `.nitpick/skills/` or `.nitpick/references/`.
- Adding ESLint comment rules.

## Done when

- [ ] `.nitpick/rules/` has one `.md` file per rule group plus `msw-backend-mocks.md`, with no nested per-rule micro-file subfolders.
- [ ] `.nitpick/config.ts` declares group markdown files without per-rule `md(...)` boilerplate.
- [ ] `.genba/roles/builder.md` and `.genba/roles/doctor.md` use `rules: ['*']`.
- [ ] `.nitpick/rules/coding.md` includes a concise Keep vs Avoid example for comments.
- [ ] Tests in `packages/nitpick/src/__tests__/` cover group markdown file generation and pass.
- [ ] `bun run build && bun run nitpick:sync` produces clean `.agents/rules/*.md`, `AGENTS.md`, and `CLAUDE.md` with no lost rules.
- [ ] `bun run ci:verify` passes.
- [ ] `bun run nitpick:check` passes.
