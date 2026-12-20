---
title: Preserve station logs and artifacts when a job crashes or is interrupted
line: standard
type: fix
priority: medium
---

## Objective

Ensure `.cell/<station>/` artifacts and worktree hook logs are archived (best-effort, redacted) whenever a job crashes, throws unexpectedly, or is stopped — and avoid losing already-written files when archiving encounters a single unreadable file.

## Context

- `packages/cell/src/runtime/loop.ts` defines `archive(deps, assignment)` (lines 109-127) and `archiveOrNote(deps, assignment, note)` (lines 129-134).
- Currently, `archive()` loops over all files in `stationDir` and `WORKTREE_LOG`; if any single `readText` or `writeText` throws, the rest of the files in that job are skipped and only a single `archive failed` timeline note is emitted.
- In `runJob()` (`packages/cell/src/runtime/loop.ts`), `archiveOrNote` runs after `runStation()` resolves or throws (lines 281-285, 298), which handles JS exceptions, but does not protect against individual file errors inside `archive()` or archive during `report()` failure paths.

## Verify first

- Check `packages/cell/src/runtime/loop.ts` and `packages/cell/src/runtime/station-operator.ts` to verify whether `step.log` is written incrementally or only after the agent exits.
- Check `packages/cell/src/runtime/context.ts` for how `runTracked` handles abort signals and whether `pane`/process output is flushed before `archiveOrNote` runs.
- Check existing tests covering `archive` in `packages/cell/src/__tests__/`.

## Requirements

- Make `archive()` in `packages/cell/src/runtime/loop.ts` per-file best-effort: if reading or writing one file fails, record a timeline note (`archive failed`) with the filename/error and continue archiving the remaining files.
- Keep the existing `\.sh(\.|$)` exclusion (pane launchers may hold the operator token) and keep `redactSecrets` on every archived file and `0o600` file mode.
- When `runJob()` catches an unexpected error or `CellStopped` / `deps.signal.aborted`, also write a small `error.txt` (redacted) into the job's run archive directory when an error message exists, so post-mortem debugging does not rely solely on `crash.jsonl`.
- If a file named `step.log` or `gate.log` is missing after a crash, do not fail archiving.

## Out of scope

- Building a separate watchdog process to recover after `SIGKILL` (handled at OS level).
- Changing `.genba-local/runs/` directory layout or `genba clean` retention rules.

## Done when

- An unreadable file in `.cell/<station>/` does not prevent other files in the same job from being archived.
- Unexpected errors and abort stops archive remaining files plus a redacted error record when applicable.
- Launcher scripts (`*.sh*`) remain excluded and secrets remain redacted in all archived files.
- `bun run check-types`, `bun run lint`, `bun run format:check`, and `bun run test` pass for touched packages.
