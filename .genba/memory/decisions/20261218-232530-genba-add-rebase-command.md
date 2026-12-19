---
scope: genba/cli
summary: Add genba rebase command with clean fast-path and herdr conflict line
why: Rebase open delivered PRs without LLM cost when clean, and run rebaser line in temporary herdr workspace on conflict
date: 2026-12-18
tags: [cli, rebase, herdr]
---

- Register `genba rebase [slug|pr] [--line <name>] [--dry-run] [--json]` in `apps/genba/src/cli/main.ts`
- Clean fast-path fetches origin, rebases in `.worktrees/rebase-pr-<n>`, runs quality-gate and secret scan, force-pushes with lease (`headSha`), removes worktree
- Conflict path leaves worktree conflicted, probes `herdr status server` for `herdr` vs headless fallback, runs `rebase` line in `once-<hex>` embedded Cell
- Fallback synthesizes `rebase` line from `BUILTIN_LINES.rebase`, default line checks, and `DEFAULT_OPERATORS.rebaser` when `.genba/lines/rebase.yml` missing
- Numeric PR target queries `forge.getPrInfo` directly without daemon; slug or no-arg queries daemon orders
