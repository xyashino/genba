---
scope: docs
summary: Unify engineering docs into memory knowledge pages
why: Engineering docs and memory knowledge duplicated content and drifted independently
date: 2026-12-14
tags: [docs, memory, knowledge]
---

- Consolidated `docs/architecture.md`, `docs/boundaries.md`, `docs/lines-and-roles.md`, and `docs/migration.md` into `.genba/memory/knowledge/`
- Kept `docs/README.md` as user-facing product overview and glossary linking to `.genba/memory/knowledge/`
- Updated `.genba/memory/knowledge/` and `.genba/memory/notes/` to drop removed `genba dream` and OEE `stats` references and fix broken `sources`
- Restricted `memoryProblemsOf` file-existence checks on `sources` to `knowledge/` and `notes/` so historical `decisions/` remain valid if cited files move
- Updated `pr-template.ts`, `README.md`, and `.nitpick/entry.md` (synced via `nitpick:sync`) to point at `.genba/memory/knowledge/`
