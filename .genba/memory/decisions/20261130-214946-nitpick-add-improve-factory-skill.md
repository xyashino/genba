---
scope: nitpick
summary: Add the improve-factory skill for watching and fixing Genba runs
why: Supervising two real runs needed diagnosis, PR health checks and factory fixes, which the CLI-only supervise-orders skill forbids
---

- `improve-factory` covers authority, preflight, watching, block diagnosis, PR health, factory fixes and the report
- `supervise-orders` stays CLI only; the new skill reuses its command table and resolutions
- Without a clear grant, pushes, force pushes and daemon changes need a question; merges need an explicit ask
- `scripts/watch.mjs` is read only and prints one line per change
  - No cleanup of processes or temp folders: it is destructive, and interrupted test runs now clean up themselves
