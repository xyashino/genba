---
scope: genba
summary: Keep decision records in repo memory with the reason behind a choice
why: Memory had no place for why a choice was made, and a root decisions folder is not something other repos have
date: 2026-12-01
sources:
  - docs/lines-and-roles.md
tags: [memory, dream, decisions]
---

- Breaking: `requireAdr` and the PR decision section use `<memory>/decisions/`, not root `decisions/`
- `kaizen` adds records only for lasting choices whose reason a source states; it never rewrites one
- Memory check requires `summary` and `why`; a `supersedes` target must exist
- Knowledge and notes cannot cite a replaced record; the folder is optional
- A station changing only decisions answers for its own files, so stale citations do not block builds
- Run summaries quote the order, delivered report and commit message, redacted and cut to 2000 characters
- Prompts say where to search for decisions without listing them
- Moved this repo's entries; decision-log rule uses the new folder and allows a `sources` list
