---
scope: genba
summary: Replace genba dream with memory feature flags and in-MR auto-update
why: Batch dream consolidation adds manual friction and delayed PRs; atomic per-MR memory updates with opt-in flags keep repo memory accurate without extra ceremony
date: 2026-12-14
tags: [memory, config, kaizen]
---

- Breaking: remove `genba dream` CLI command, `dream.yml` line, `manifest.dream`, `dream.json` marks, and `dream` checks in `doctor`
- Extend `manifest.memory` in `.genba/config.json` to `{ enabled, dir, autoUpdate }` while keeping string paths backward-compatible
- When `memory.enabled` is false, skip `## Memory` prompt injection, role memory guards, pre-deliver updates, and `doctor` memory validation
- When `memory.enabled` and `memory.autoUpdate` are true, run the configured `kaizen` operator before `deliver` with the diff, retry failures, and touched memory pages
- Lock `kaizen` to `.genba/memory/**` with `requireDiff: false`, commit memory edits into the same MR, and roll back with a warning if the memory step fails or blocks
