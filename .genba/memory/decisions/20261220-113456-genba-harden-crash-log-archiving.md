---
scope: genba
summary: Archive station logs per file and save error.txt on crash or abort
why: Prevent one unreadable file from dropping other logs and keep redacted error context in the run archive
date: 2026-12-20
sources:
  - packages/cell/src/runtime/loop.ts
  - packages/cell/src/__tests__/loop-archive.test.ts
tags: [cell, archive, logging]
---

- Made `archive()` in `packages/cell/src/runtime/loop.ts` best-effort per directory and per file
  - Logs `archive failed` with filename and error, then continues remaining files
  - Skips missing `step.log` and `gate.log` without emitting failure notes
- Kept `\.sh(\.|$)` exclusion, `redactSecrets`, and `0o600` mode for archived files
- Added `archiveError()` to write redacted `error.txt` (`0o600`) when `runJob()` catches an unexpected error or abort with a non-empty message
- Extended `packages/cell/src/__tests__/loop-archive.test.ts` for unreadable files, unexpected errors, abort messages, and missing logs
