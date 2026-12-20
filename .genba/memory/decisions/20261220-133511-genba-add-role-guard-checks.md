---
scope: genba
summary: Add repo-defined fast guard scripts to ROLE.md
why: Let agents fix failing deterministic checks during operator done before running the full inspection gate
date: 2026-12-20
sources:
  - packages/cell/src/domain/role.ts
  - packages/cell/src/runtime/guard-validator.ts
  - packages/cell/src/runtime/station-operator.ts
---

- Add optional `guards.checks` array (`{ exec, timeout? }`, default `[]`, default timeout `30s`) to `role.ts`
  - Reject empty/whitespace `exec`, invalid duration strings, and unknown keys via `z.strictObject`
  - Keep `validateRoleGuards` pure and inherit/override `checks` in `mergeExtendedRole`
- Add `guardCheckViolations` in `guard-validator.ts` to run each check sequentially via `runTracked`
  - Inherit only `job.manifest.envAllowlist` so `DEFAULT_PROTECTED_PREFIXES` (`GENBA_*` stripping) stays active
  - Log output to `<stationDir>/guard.log` and collect all failures with command, exit code or `timed out`, and `tailOf(log)`
- Run `guardCheckViolations` inside `handle()` in `station-operator.ts` only after structural `guardViolations` pass
  - Skip shell guard checks for `blocked` reports and post-exit verification
