---
scope: genba/doctor
summary: Warn in genba doctor when hc stops on logout
why: Unattended Linux VPS hosts need loginctl enable-linger so herdr-core stays alive after SSH logout
date: 2026-12-21
sources:
  - apps/genba/src/cli/services/doctor-probes.ts
  - apps/genba/src/standalone/rebase.ts
tags: [herdr, doctor, vps]
---

- Kept `packages/host/src/herdr-workspaces.ts` intact since PR #165 already migrated it to active `hc ls/kill/rm` cleanup
- Extended `herdrCheck` in `apps/genba/src/cli/services/doctor-probes.ts` to read top-level `keeps_running_after_logout` and `logout_linger_user` from `hc server status --json`
  - Returns `warn` with `sudo loginctl enable-linger -- <user>` when `keeps_running_after_logout === false`
  - Treats `true`, `null`, and omitted as `ok`
- Updated `ensureHerdrRunning` in `apps/genba/src/standalone/rebase.ts` to accept `warn` (`check.level !== 'fail'`)
- Added doctor unit tests in `apps/genba/src/__tests__/doctor.test.ts` covering `false`, `true`, `null`, and omitted linger fields
