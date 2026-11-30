---
title: Inline resolved rule files near top of station prompts
line: standard
priority: high
depends_on: simplify-nitpick-rules-layout
---

## Objective

Inline resolved mandatory rule files directly into `prompt.md` above the role body (and before `{{diff}}` in doctor audits) so every runner sees all mandatory rules on turn 1 without extra file-read hops.

## Context

- `packages/cell/src/runtime/prompt.ts` (`readSection`, `promptFooter`) currently appends `## Rules` at the bottom of `prompt.md` as a bare list of file paths (`- .agents/rules/coding.md`), requiring 8+ file-read tool calls before the agent starts.
- `packages/cell/src/runtime/station-operator.ts` (`runAgent`, lines 289-316) builds `prompt` as `${renderRole(...)}\n\n${promptFooter(...)}`. For `doctor` (`.genba/roles/doctor.md`), this places `## Rules` after the full `{{diff}}`, `{{gateOutput}}`, `## Instructions`, and `## Finish`.
- `packages/cell/src/runtime/station-operator.ts` already has `readAll()` (lines 146-158) which reads markdown files and inlines them as `### <path>\n\n<content>` for `.genba/lessons/<role>.md`.
- All `.agents/rules/*.md` files combined are ~6.1 KB (~1.5k tokens).
- Because `genba` outputs rules to `.agents/rules/` (not `.claude/rules/`) to stay runner-agnostic, runner CLIs such as `claude` do not auto-load them.

## Requirements

- In `packages/cell/src/runtime/station-operator.ts`, read the resolved rule files (or `fallback` instruction files when the role lists no rules) from `workspace.path` and pass their path and content to prompt assembly.
- In `packages/cell/src/runtime/prompt.ts`, place `## Rules` above the rendered role body so mandatory rules always appear before `## Work Order`, `## Diff`, and `## Instructions`.
- Strip leading YAML frontmatter (`---\n...\n---`) from inlined rule files so tool-specific `trigger:` metadata does not clutter other runners' prompts. Do not modify files on disk.
- Enforce a total byte budget (default `16_384` bytes across resolved rule files):
  - When total rule bytes <= budget, inline each file under `### <path>`.
  - When total rule bytes > budget, fall back to the existing path-list section (`Read each file in full before you start...`) so huge external rulebooks do not blow up context.
- Keep `## Skills`, `## Wiki`, `## Station Inputs`, `## Output Files`, and `## Reporting` in `promptFooter` below the role body.
- In `.genba/roles/doctor.md`, add an explicit audit check: inspect every comment added in the diff against the minimal-comments rule (allow non-obvious constraints/workarounds; flag comments that only restate the code or types as blocking).

## Open decisions

- Inline byte budget: default `16_384` bytes (covers genba's ~6.1 KB rules with room to grow, falls back to path list above 16 KB).
- Placement of `## Rules`: default is a header section prepended before `renderRole(...)` rather than adding a required `{{rules}}` template input to every role file, so existing custom `.genba/roles/*.md` files keep working without edits.

## Out of scope

- Inlining skills or wiki pages (must remain on-demand indexes).
- Changing `.nitpick/` or `.agents/rules/` layout (handled by `simplify-nitpick-rules-layout`).
- Changing runner CLI flags or adding ESLint comment rules.

## Done when

- [ ] `prompt.md` written by `runAgent` places `## Rules` with inlined rule contents above the role body (before `## Work Order` and `## Diff`).
- [ ] Leading YAML frontmatter is stripped from inlined rule content while files on disk stay untouched.
- [ ] When total resolved rule size exceeds the byte budget, `## Rules` falls back to listing file paths.
- [ ] When a role lists no rules, `fallback` instruction files follow the same inline-or-budget behaviour.
- [ ] `.genba/roles/doctor.md` explicitly instructs auditing added comments in the diff against the minimal-comments rule.
- [ ] Unit tests in `packages/cell/src/__tests__/` cover: rule inlining before body, frontmatter stripping, over-budget path-list fallback, and empty-rules fallback.
- [ ] `bun run ci:verify` passes.
- [ ] `bun run nitpick:check` passes.
