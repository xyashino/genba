---
scope: genba/cell
summary: Inline mandatory rules above the station prompt body
why: Runners saw only a bare list of rule paths at the bottom of prompt.md and spent 8+ file reads before starting work
date: 2026-12-01
---

- Station prompt puts `## Rules` above the role body, so doctor sees rules before `{{diff}}`
- Rule files are read by the operator and inlined under `### <path>` when total size is at most 16_384 bytes
- Leading YAML frontmatter is stripped from inlined content; files on disk are untouched
- Over budget, `## Rules` falls back to the path list
- With no listed rules, repo instruction files (AGENTS.md, CLAUDE.md, ...) follow the same inline-or-budget rule
- Skills, wiki, station inputs, output files and reporting stay below the role body
- Doctor role audits comments added in the diff against the minimal-comments rule
