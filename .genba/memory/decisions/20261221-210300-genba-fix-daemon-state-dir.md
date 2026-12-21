---
scope: genba
summary: Store daemon state in XDG_STATE_HOME and validate daemon pid holder
why: systemd-logind wipes XDG_RUNTIME_DIR on SSH logout while detached daemons stay alive, and pid reuse after reboot permanently blocks daemon start.
date: 2026-12-21
sources:
  - packages/line/src/state-dir.ts
  - packages/host/src/fs/pid-file.ts
  - packages/factory/src/start.ts
tags: [daemon, state-dir, pid-file, vps]
---

- Switch `stateDirOf` from `XDG_RUNTIME_DIR` to `XDG_STATE_HOME` (fallback `~/.local/state`) so `addr` and `cli-token` survive SSH logout and stay consistent across shells and services.
- Allow async `isAlive` predicate in `createPidFile`.
- Verify `daemon.pid` holder command contains `__daemon` in `startFactory` before treating a live PID as an active daemon, reclaiming stale PIDs reused by unrelated processes after crash or reboot.
- Update tests (`state-dir`, `process-fs`, `daemon-link`, `sync`, `e2e`) and `boundaries.md` to match.
