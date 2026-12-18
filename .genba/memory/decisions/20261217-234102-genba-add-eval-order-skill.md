---
scope: genba
summary: Add eval-order skill for A/B comparison of Genba runs
why: Need a repeatable workflow to compare lines, models, roles, rules, and memory using local runs and blind diff judging
date: 2026-12-17
sources:
  - .nitpick/skills/eval-order/SKILL.md
  - .nitpick/config.ts
tags: [skill, eval, nitpick]
---

- Add `.nitpick/skills/eval-order/SKILL.md` with explicit-only activation and register it in `.nitpick/config.ts`
- Document 5-step A/B workflow: setup with pinned base SHA, `genba run --once --no-deliver --slug <slug>-eval-{a,b}`, deterministic metrics collection, blind read-only subagent judge, and side-by-side report
- Include recipes for comparing lines/models, validating `.genba/roles/` edits, ablating rules or `.genba/memory/` via `--base`, and testing single-role lines
- Default to asking before deleting scratch branches `genba/<slug>-eval-a` and `genba/<slug>-eval-b`
- Sync generated skill files into `.agents/skills/eval-order/`, `.claude/`, `AGENTS.md`, and `CLAUDE.md` via `bun run nitpick:sync`
