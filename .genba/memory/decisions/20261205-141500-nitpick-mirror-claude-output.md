---
scope: nitpick
summary: Add mirror output so .claude is generated same as .agents
why: Claude Code reads .claude; it must stay identical to .agents without manual copying
date: 2026-12-05
---

- New `mirror: true` output entry copies every file of the first output under another path
  - Stale managed files in mirror dirs are removed by `--sync` and flagged by `--check`
- `.nitpick/config.ts` mirrors `.agents` into `.claude`; `settings.local.json` stays untouched
