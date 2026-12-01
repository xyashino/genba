---
scope: genba
summary: Add genba clean to prune closed runs and finished order branches
why: Stop closed and merged order worktrees, branches and run folders piling up locally
date: 2026-11-29
tags: [clean, worktrees, runs]
---

- Add `genba clean [--dry-run] [--json]` in `apps/genba/src/cli/commands/clean.ts`, routed and documented in `main.ts`
- Remove `.genba-local/runs/<orderId>/` when its Forge PR is `closed`; merged run folders stay for `genba dream`
- Remove `.worktrees/<slug>` and local `genba/<slug>` only when all hold:
  - The local branch `genba/<slug>` exists; a worktree folder with no branch is kept
  - The worktree, if present, has no uncommitted work: `git status --porcelain --ignored` lists nothing but regenerable output; a failed check keeps it
  - Regenerable output: `node_modules`, `.turbo`, `dist` at any depth; `.agents`, `.cell`, `.cursor`, `.husky/_`, `.mcp.json`, `AGENTS.md`, `CLAUDE.md` at root. Any other ignored file (e.g. `.env`) keeps it
  - PR path: a run of the slug is `merged` or `closed`, no run of the slug is `open`, the branch tip is committed before the newest run `recordedAt` (checked to the second), and the branch has its own commits in its reflog
  - Ancestor path: the branch is an ancestor of the base ref and has its own commits in its reflog
- Never delete an order whose PR is `open`, or an unmerged branch with no run summary
- Read every PR status before the first deletion, so a Forge error removes nothing
- Remove orders before run folders, so a retry after a partial failure still sees the PR status
- Never remove the worktree the command runs inside
- Test on a real temp git repo with a fake forge in `apps/genba/src/__tests__/clean.test.ts`
