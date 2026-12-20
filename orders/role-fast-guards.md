---
title: Add repo-defined fast guard scripts to ROLE.md
line: standard
type: feat
priority: high
---

## Objective

Allow roles in `ROLE.md` to declare fast deterministic guard shell commands that run during `genba operator done`, giving agents immediate `422 guard_failed` feedback before invoking the full quality gate.

## Context

- `packages/cell/src/domain/role.ts`:
  - Defines `guardsSchema` with `requireDiff`, `preserveCommits`, `forbidPaths`, and `allowPaths`.
  - `mergeExtendedRole(...)` merges child roles using `extends: builtin:<role>` with base roles.
  - `validateRoleGuards(...)` is pure (no filesystem or process calls).
- `packages/cell/src/runtime/guard-validator.ts` exports `guardViolations(job, target)` which runs `validateRoleGuards` and memory checks.
- `packages/cell/src/runtime/station-operator.ts` calls `guardViolations(job, target)` in two places:
  1. Inside `handle()` (around line 350) when the agent reports via `genba operator done` / `verdict`.
  2. After the agent process exits (around line 413) to catch post-report worktree mutations.

## Requirements

- In `packages/cell/src/domain/role.ts`:
  - Add optional `checks` to `guardsSchema`: an array of `{ exec: string, timeout?: string }` (default `[]`, default timeout `30s`, using the same duration parsing pattern or strict schema style as `packages/line/src/line.ts`).
  - Reject empty `exec` commands and invalid timeout durations.
  - Wire `checks` in `mergeExtendedRole(...)`: when child declares `guards.checks`, use child's list; otherwise inherit base's list.
  - Keep `validateRoleGuards(...)` pure — do not spawn processes inside `domain/role.ts`.
- In `packages/cell/src/runtime/guard-validator.ts`:
  - Add `guardCheckViolations(job, target)` that executes each `role.config.guards.checks` entry sequentially in `workspace.path` via `runTracked(...)` with `inherit: job.manifest.envAllowlist` and a log file in `stationDir` (for example `guard.log`).
  - On non-zero exit or timeout, collect a violation message containing the command, exit code or `timed out`, and `tailOf(log)`.
- In `packages/cell/src/runtime/station-operator.ts`:
  - Inside `handle()`, run structural `guardViolations(job, target)` first; only if structural guards pass, run `guardCheckViolations(job, target)`. If any fail, return `422 guard_failed` with the violation list so the agent can fix and report again.
  - Do not run shell `guardCheckViolations` in the post-exit check (keep structural `guardViolations` there).
  - Do not run `guardCheckViolations` when `outcome.kind === 'blocked'`.
- Keep `DEFAULT_PROTECTED_PREFIXES` (`GENBA_*` stripping) active for guard commands.

## Verify first

- Check `packages/cell/src/__tests__/role.test.ts` for existing `guards` and `extends` tests to match conventions.
- Check whether `packages/cell/src/runtime/station-operator.ts` tests mock `runTracked` / `ProcessPort` in a way that affects `genba operator done`.
- Check if `role.ts` can reuse duration parsing from `@repo/line/line` or should keep a minimal local helper (check ESLint package boundaries in `.genba/memory/knowledge/boundaries.md`).

## Open decisions

- Guard check syntax: object `{ exec, timeout? }` only vs also allowing plain string shorthand | default: object `{ exec, timeout? }` (matches `line.yml` style and avoids ambiguity).
- Stop on first failing guard check vs run all checks and report all failures | default: run all checks and return every failure in `violations` so the agent fixes them in one round.
- Default timeout for each guard check | default: `30s`.

## Out of scope

- Replacing `inspection` station checks (`quality-gate`).
- Running fast guard scripts for `blocked` reports or post-exit verification.
- Modifying builtin roles under `packages/cell/src/builtin/roles/`.

## Done when

- [ ] `parseRole` accepts `guards.checks` entries with `{ exec, timeout? }`, defaults `checks` to `[]` and `timeout` to `30s`, and rejects empty `exec`
- [ ] A child role using `extends: builtin:builder` inherits base `guards.checks` when omitted and replaces them when specified
- [ ] During `genba operator done`, a failing guard script returns `422 guard_failed` with the command and log tail so the agent can fix and retry
- [ ] Structural guard failures (missing outputs, forbidden paths, empty diff) fail immediately without spawning guard shell scripts
- [ ] Guard scripts are skipped for `blocked` reports and post-exit checks
- [ ] `bun run test`, `bun run lint`, `bun run check-types`, `bun run format:check`, and `bun run nitpick:check` pass
