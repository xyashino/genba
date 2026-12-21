---
title: Add genba templates sync and ls commands with doctor drift check
line: standard
type: feat
priority: medium
depends_on: cell-herdr-template-compiler
plan: herdr-templates-sync
---

## Objective

Add `genba templates sync` and `genba templates ls` CLI commands in `apps/genba` that export `.genba/config.json` (plus optional `--line <name>` overrides) and `.genba/roles/*.md` into `herdr-core`'s templates directory while keeping `.genba/` as the single source of truth, and add a non-blocking drift check to `genba doctor`.

## Context

- `apps/genba/src/cli/main.ts` dispatches subcommands via `defineCommand` and prints `USAGE`; `apps/genba/src/cli/commands/config.ts` (`config migrate`) is the reference pattern for local config commands with `--dry-run` and `--json`.
- `apps/genba/src/cli/context.ts` provides `CliDeps`, `repoRootOf`, and `manifestOf`.
- `packages/line/src/manifest.ts` defines `manifest.operators`, `manifest.mechanic`, `manifest.project`, `manifest.rules`, `manifest.skills`, `manifest.memory`.
- `packages/line/src/line.ts` exports `parseLine(yaml, options)` and `checksOfLine(line)`.
- `packages/line/src/runtime-paths.ts` exports `linePathOf(name)` and `rolePathOf(name)`.
- `apps/genba/src/cli/services/doctor-probes.ts` implements `genba doctor` checks.
- `herdr-core` template directory resolution:
  - `$XDG_CONFIG_HOME/herdr-core/templates` when `XDG_CONFIG_HOME` is set and non-empty (both POSIX and Windows).
  - Else `%APPDATA%\herdr-core\templates` on Windows (`process.platform === 'win32'`).
  - Else `~/.config/herdr-core/templates` on Linux/macOS (`homedir()`).
- CI has no runner CLIs installed; tests must not probe real `PATH` or write to real `~/.config/herdr-core/templates`.

## Requirements

- Create `apps/genba/src/cli/commands/templates.ts` implementing:
  - `herdrTemplatesDirOf(options?: { dir?: string; env?: NodeJS.ProcessEnv; platform?: NodeJS.Platform; homeDir?: string }): string`:
    - `--dir` wins, else `XDG_CONFIG_HOME`, else `%APPDATA%` on `win32`, else `~/.config`.
  - `runTemplatesSync(deps, options)`:
    - Options: `{ dryRun: boolean; json: boolean; prune: boolean; dir?: string; prefix?: string; line?: string }`.
    - Loads `repoRootOf(deps)` and `manifestOf(deps, root)`.
    - Resolves operator map:
      - Without `--line`: `manifest.operators` plus `mechanic: manifest.mechanic` when `'mechanic'` is not already in `manifest.operators`.
      - With `--line <name>`: reads `.genba/lines/<name>.yml` (throws `CliError` if missing/invalid), parses with `parseLine(raw, { operators: manifest.operators, mechanic: manifest.mechanic })`, uses resolved line `operators` + `mechanic` (and `checksOfLine(line)`).
    - For each operator (sorted alphabetically by operator key for deterministic output):
      - Loads role from `.genba/roles/<profile>.md` if present, else `BUILTIN_ROLES[profile]` (throws `CliError` if neither exists).
      - Parses role via `parseRole(markdown, BUILTIN_ROLES)`.
      - Resolves guidance paths via `guidanceOf` + `resolveGuidance` against `root`.
      - Builds launch command via `deps.catalog.interactiveLaunch(agent.runner, { model: agent.model, permission: agent.permission })`. If `undefined`, record a warning and action `'skipped'` (reason: unsupported runner for interactive templates) rather than crashing other operators.
      - Checks `await deps.catalog.isInstalled(agent.runner)`: if `false`, still compile and write the template, but attach a warning (`runner "<name>" is not installed locally`).
      - Compiles via `compileHerdrTemplate(...)`.
      - Reads existing target file if present:
        - Absent -> action `'created'`, write unless `dryRun`.
        - Present with identical content -> action `'unchanged'`.
        - Present with `parseHerdrTemplateMeta(existing)?.generatedBy === 'genba'` -> action `'updated'`, write unless `dryRun`.
        - Present WITHOUT `generated_by: genba` -> action `'skipped'` with warning (`existing file is not managed by genba; refusing to overwrite`). Never overwrite hand-written templates.
    - When `--prune` is set:
      - Scans `*.md` in target dir; for each file not in the current synced set whose `parseHerdrTemplateMeta` has `generatedBy === 'genba'` AND `project === sanitizedProject` (and matching `line` when `--line` is set, or no `line` when `--line` is omitted):
        - Records action `'pruned'` and removes file unless `dryRun`.
      - Never prunes hand-written templates or templates belonging to another `genba_project`.
    - Prints concise human summary (per-template status + warnings + target dir) or `--json` object `{ dir, dryRun, line, templates: [...], warnings: [...] }`.
    - Returns `EXIT.ok`.
  - `runTemplatesList(deps, options)`:
    - Options: `{ json: boolean; dir?: string; prefix?: string; line?: string }`.
    - Compares current repo's compiled templates against target dir and reports each entry as `'synced'`, `'stale'`, `'missing'`, or `'conflict'` (unmanaged file with same name), plus any orphaned Genba-managed templates for this project as `'orphaned'`.
- Wire commands in `apps/genba/src/cli/main.ts`:
  - `templates sync [--line <name>] [--prefix <name>] [--dir <path>] [--prune] [--dry-run] [--json]`
  - `templates ls [--line <name>] [--prefix <name>] [--dir <path>] [--json]`
  - Document both in `USAGE`.
- Add a non-blocking check in `apps/genba/src/cli/services/doctor-probes.ts`:
  - Check if any `generated_by: genba` templates for `manifest.project` exist in the default `herdr-core` templates dir.
  - If none exist, pass silently (do not warn users who do not use `herdr-core` templates).
  - If some exist and any are `stale` or `orphaned` vs current `.genba/config.json` / `.genba/roles/`, emit a warning recommending `genba templates sync`.
- Add black-box tests in `apps/genba/src/__tests__/templates-sync.test.ts` covering:
  - Default sync writes templates for all manifest operators + mechanic into `--dir <temp>` and uses models from `.genba/config.json`.
  - Re-sync after changing a model in `.genba/config.json` updates only the affected templates; unchanged templates report `'unchanged'`.
  - `--line <name>` applies line operator model overrides.
  - `--dry-run` performs zero writes/deletes and reports planned actions.
  - Hand-written template with same filename is skipped (never overwritten).
  - `--prune` removes stale Genba-managed templates for this project only, leaving hand-written and other-project templates untouched.
  - `templates ls` reports `synced`, `stale`, `missing`, `conflict`, and `orphaned` states accurately (human and `--json`).
  - `herdrTemplatesDirOf` resolution for `--dir`, `XDG_CONFIG_HOME`, `win32` `APPDATA`, and POSIX default.
  - `genba doctor` reports drift warning only when synced templates for this project exist and are stale.
- Add one ADR entry in `.genba/memory/decisions/` following `.agents/rules/decision-log.md`.

## Open decisions

- Syncing when a runner binary is not installed locally | default: still write the template and emit a warning (supports preparing templates before installing or syncing on a host with different tools).
- `genba doctor` behavior when user has never run `genba templates sync` | default: stay silent/pass so templates remain opt-in.

## Out of scope

- Auto-running `genba templates sync` inside `genba init` or `genba start`.
- `runner: template:*` execution inside Genba lines.
- Pushing templates to remote machines (`--on <machine>`).

## Done when

- [ ] `genba templates sync --dir <tmp>` creates valid `herdr-core` templates for all operators in `.genba/config.json` using each operator's configured runner and model
- [ ] Changing a model in `.genba/config.json` and re-running `genba templates sync` updates the generated `command:` line
- [ ] `--line`, `--prefix`, `--dry-run`, `--prune`, and `--json` behave as specified
- [ ] Hand-written templates without `generated_by: genba` are never overwritten or pruned
- [ ] `genba templates ls` reports `synced`, `stale`, `missing`, `conflict`, and `orphaned` status
- [ ] `genba doctor` warns on stale synced templates and stays silent when none are synced
- [ ] `bun run --filter @repo/genba test` passes
- [ ] `bun run --filter @repo/genba lint` passes
- [ ] `bun run --filter @repo/genba check-types` passes
- [ ] `bun run format:check` and `bun run nitpick:check` pass
