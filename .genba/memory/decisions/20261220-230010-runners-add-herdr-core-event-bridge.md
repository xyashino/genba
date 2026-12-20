---
scope: runners
summary: Subscribe to hc events inside herdr-core runner
why: Replace 200ms wait polling with hc event stream and emit safe UTC fact events
date: 2026-12-20
tags: [runners, herdr-core, events]
---

- Added HerdrCoreEventKind and HerdrCoreFactEvent types with allow-listed payload fields
  - Emits created, status, turn, finished, lost, restarted, removed as [FACT]_HERDR_*
  - Drops env, argv, secrets, and raw prompt text before emitting
- Added lazy single-stream hc events --json --label genba=true controller in createHerdrCoreRunner
  - Handles heartbeats, malformed JSON lines, and stale seq after snapshot recovery
  - Reconciles missed events via hc ls --json --label genba=true snapshot
  - Reconnects with exponential backoff and uses bounded hc get fallback only while stream is down
- Passed cell shutdown AbortSignal to createHerdrCoreRunner in packages/cell/src/runtime/deps.ts
- Left legacy herdr.ts and headless.ts unchanged
