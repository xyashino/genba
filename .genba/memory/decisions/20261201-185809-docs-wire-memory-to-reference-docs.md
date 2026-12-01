---
scope: docs
summary: Link memory pages to the reference docs so doc changes flag them
why: Detail lives in docs, and memory pages cited some of them without being marked stale when they changed
date: 2026-12-01
sources:
  - .genba/memory/knowledge/index.md
---

- `docs/` stays the detailed reference; knowledge summarizes and links, never copies
- Knowledge index lists each doc and what to read it for
- Each page lists its docs in `paths` and `sources`, so `doctor` and the dream brief flag it after a doc change
- `kaizen` follows the same rule in any repo with reference docs and never edits them
