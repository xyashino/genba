---
title: Add pure herdr-core template compiler and probes exports in cell
line: standard
type: feat
priority: medium
depends_on: runners-interactive-launch-profiles
plan: herdr-templates-sync
---

## Objective

Add a pure `herdr-core` template compiler in `packages/cell/src/domain/herdr-template.ts` that compiles a Genba `RoleDefinition`, operator config, `InteractiveLaunchSpec`, and repo guidance paths into a valid `herdr-core` Markdown template with ownership metadata, and expose read-only role/template helpers through `@repo/cell/probes`.

## Context

- `packages/cell/src/domain/role.ts` already parses `.genba/roles/*.md` with `extends: builtin:<role>`, renders Handlebars inputs via `renderRole`, and extracts guidance entries via `guidanceOf`.
- `packages/cell/src/builtin/registry.ts` exports `BUILTIN_ROLES` (`planner`, `builder`, `doctor`, `kaizen`, `mechanic`, `rebaser`).
- `packages/cell/src/domain/guidance.ts` exports `resolveGuidance` and `skillIndexOf`.
- `packages/cell/src/probes.ts` is the narrow read-only entrypoint that `apps/genba/src/cli/` imports (`apps/genba` CLI must not import factory internals).
- `packages/cell/eslint.config.mjs` requires `packages/cell/src/domain/**` to stay pure with zero node/bun IO.
- `herdr-core` template format requirements:
  - File name `<name>.md`; filename without `.md` is the template name.
  - Header starts and ends with `---`, line-based `key: value` (not full YAML): literal text after first `:`, trimmed at each end, no YAML quotes, no multiline values.
  - Recognized header keys: `command` (required), `description`, `ready`, `submit`, `stop`, `paste_gap_ms`. Unknown keys are ignored by `herdr-core`.
  - Body is opening instructions; `herdr-core` appends the caller's task after a blank line.

## Requirements

- Create `packages/cell/src/domain/herdr-template.ts` (pure, zero IO):
  - `HerdrTemplateInput`:
    - `project`: string (from `manifest.project`)
    - `prefix?`: string (defaults to `project`)
    - `operator`: string (operator key from manifest or line, e.g. `doctor`, `builder`)
    - `role`: `RoleDefinition`
    - `permission`: `'read' | 'write'`
    - `launch`: `InteractiveLaunchSpec` (from `@repo/runners/runner.port`)
    - `guidance`: `{ rules: readonly string[]; skills: readonly string[]; memoryDir?: string }`
    - `checks?`: `readonly string[]`
    - `lineName?`: string
  - `HerdrTemplateOutput`: `{ name: string; fileName: string; content: string; warnings: readonly string[] }`.
  - `HerdrTemplateMeta`: `{ generatedBy?: string; project?: string; role?: string; line?: string }`.
  - `sanitizeTemplateName(prefix: string, operator: string): string`: lowercase `[a-z0-9-]`, collapses repeated hyphens, trims leading/trailing hyphens, max 64 chars. Throws if empty after sanitization.
  - `compileHerdrTemplate(input: HerdrTemplateInput): HerdrTemplateOutput`:
    - Builds header lines with no YAML quoting and single-line sanitized values (replace any `\r`/`\n` with spaces, trim):
      - `description`: concise single-line summary including operator, project, permission, and optional line name (e.g. `Genba doctor role for genba (read)`).
      - `command`: `input.launch.shellCommand`.
      - Optional `ready`, `submit`, `stop`, `paste_gap_ms` emitted only when defined on `input.launch.terminal`.
      - Ownership marker fields (ignored by `herdr-core`): `generated_by: genba`, `genba_project: <sanitized-project>`, `genba_role: <operator>`, and optional `genba_line: <lineName>`.
    - Renders `input.role` body for ad-hoc interactive use:
      - Supplies ad-hoc input values for all declared `role.prompt.input` keys so no raw `{{...}}` placeholders remain:
        - `order`: `'See the task appended below.'`
        - `diff`: `'Inspect the current repository diff directly with git.'`
        - `gateOutput`: `'No pre-run gate output in ad-hoc mode; run repo checks if needed.'`
        - `feedback`: `'None.'`
        - `checks`: bullet list of `input.checks` if provided, else `'None.'`
        - `operatorCommand`: `'Report your result directly to the user (ad-hoc mode; do not run genba operator).'`
        - Any other declared input key: `'See the task appended below.'`
      - Strips or rewrites factory-only `.cell/` / `genba operator` instructions only via rendered inputs (do not corrupt user role prose), and appends a short `## Ad-Hoc Mode` note clarifying that `genba operator` commands do not apply outside a Genba run.
      - Appends a `## Repo Guidance` section listing `guidance.rules`, `guidance.skills`, and `guidance.memoryDir` (when non-empty).
    - Emits deterministic output with trailing `\n` so unchanged re-syncs diff cleanly.
  - `parseHerdrTemplateMeta(markdown: string): HerdrTemplateMeta | null`:
    - Parses the line-based `---` header and extracts `generated_by`, `genba_project`, `genba_role`, `genba_line`.
    - Returns `null` if file does not start with a valid `---` ... `---` header.
- Export from `packages/cell/src/probes.ts`:
  - `compileHerdrTemplate`, `parseHerdrTemplateMeta`, `sanitizeTemplateName` and their types.
  - `BUILTIN_ROLES`, `parseRole`, `guidanceOf`, `resolveGuidance` (read-only helpers needed by `apps/genba` CLI).
- Add black-box unit tests in `packages/cell/src/__tests__/herdr-template.test.ts` covering:
  - Header formatting: valid `---` fences, literal `key: value`, no YAML quotes, newline stripping in `description`, optional `ready`/`submit`/`stop`/`paste_gap_ms`, ownership markers.
  - Body rendering: built-in `doctor` and `builder` roles compile with zero unrendered `{{...}}` tokens, include `## Repo Guidance`, and include `## Ad-Hoc Mode`.
  - Custom role using `extends: builtin:doctor` compiles with merged body and rules.
  - `parseHerdrTemplateMeta` identifies Genba-managed templates vs hand-written templates (`generatedBy === undefined`) vs non-template files (`null`).
  - `sanitizeTemplateName` handles uppercase, slashes, spaces, and length cap.
  - Public TypeScript types verified in tests.
- Add one ADR entry in `.genba/memory/decisions/` following `.agents/rules/decision-log.md`.

## Open decisions

- Handling factory-specific `## Finish` text in built-in roles | default: keep role text intact, render `{{operatorCommand}}` with an explicit ad-hoc note, and append `## Ad-Hoc Mode` at the bottom rather than brittle regex stripping of arbitrary role headings.

## Out of scope

- Writing files to disk or resolving OS config directories (`XDG_CONFIG_HOME` / `%APPDATA%`).
- CLI argument parsing or `genba templates` commands (handled in `genba-templates-sync-command`).
- Modifying `ROLE.md` runtime rendering used by `packages/cell/src/runtime/station-operator.ts`.

## Done when

- [ ] `compileHerdrTemplate` produces valid, deterministic `herdr-core` templates with ownership markers and zero unrendered Handlebars placeholders
- [ ] `parseHerdrTemplateMeta` distinguishes Genba-managed templates from hand-written user templates
- [ ] `@repo/cell/probes` exports the pure compiler and read-only role/guidance helpers
- [ ] `packages/cell/src/domain/herdr-template.ts` performs zero IO and passes ESLint import walls
- [ ] `bun run --filter @repo/cell test` passes
- [ ] `bun run --filter @repo/cell lint` passes
- [ ] `bun run --filter @repo/cell check-types` passes
- [ ] `bun run format:check` and `bun run nitpick:check` pass
