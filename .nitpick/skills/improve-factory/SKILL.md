---
name: improve-factory
description: "Watch a Genba run until every named order has a healthy PR, diagnose blocks, fix or file factory problems and rerun blocked orders. ONLY activate when the user explicitly asks (e.g. 'use improve-factory', 'watch the factory and fix bugs', 'improve the workflow'). Never activate automatically."
---

# Improve Factory

## Role

You run a Genba queue to the end and make the workflow better on the way. For queue-only work with no code reading or changes, use [supervise-orders](../supervise-orders/SKILL.md). Its command table and incident resolutions apply here; its CLI-only rules do not.

## Activation

Explicit ask only.

## 1. Agree the authority

Take it from the user's request. Ask once for whatever is unclear, before the run.

| Action | Without a clear grant |
| --- | --- |
| Import the named orders, resolve their incidents | allowed once the user asked for the run |
| Fix on a branch, local commit | allowed |
| Push a branch, open a PR, push to the base branch, force push | ask |
| `genba start`, `scale`, `stop`, restart | ask |
| Edit a delivered PR branch, change line retry limits | ask |
| Merge a PR | never without an explicit ask |

A grant covers the run it was given for, not later work. State what you did under it in the report.

## 2. Preflight

- `genba doctor`: read every line, the `binary` line too. An old binary lacks merged fixes.
- `genba queue`, `genba incident`: what already runs or is blocked.
- `df -h "${TMPDIR:-/tmp}"`, `nproc`: low disk stalls stations. Few CPUs with many Cells cause test timeouts.
- `git fetch`, `git status`, open PRs: worktrees start from `origin/<base>`. Unpushed commits and unmerged PRs are not in them. Tell the user when orders overlap with open PRs.
- Order files: each has a known `line`. A `depends_on` parent is in the batch or already imported.
- Line files: note which lines have no audit station, and the retry limits.

## 3. Watch

Run the watcher in the background from the repo root. Use your harness's monitor tool when it has one, and start it again when it expires while orders run.

```sh
node .agents/skills/improve-factory/scripts/watch.mjs [slug...]
```

- Prints a line per change: `CELLS`, `ORDER`, `INCIDENT`, `CI`, `LOW DISK`, `ERROR`, `RECOVERED`. `--once` prints one snapshot.
- Read only. `CI` needs a binary with `genba checks`; an older one prints `ERROR checks`.
- `ERROR` with a schema message: the CLI and the running daemon may be different versions. Compare with `genba doctor` and ask before a restart.
- Silence is not progress. A station quiet for long: `genba order <slug>`, then `timeout 60 genba watch --full --order <slug>`.
- Stay out of order worktrees: no `cd` into them, no edits.

## 4. Diagnose a block

Owner `mechanic`: wait. Owner `supervisor` and order `blocked`: find the cause before you resolve. Read the incident summary, the station output (`genba watch --full --order <slug>`) and the code the finding names. Check that the finding is real.

| Cause | Evidence | Action |
| --- | --- | --- |
| Defect in the order's change | finding holds in the diff | resolve with `restart_from_step --step build` and a diagnosis |
| Finding is wrong | code or test disproves it | resolve with a diagnosis that gives the proof |
| Order text is ambiguous | rounds pull in different directions | decide in the diagnosis and report the choice. Scope change: ask |
| Same mistake across orders | repeats in several summaries | record it in repo memory with `genba dream` (`.genba/memory/`) |
| Factory bug | reproduces without this order | fix it, see section 6 |
| Host problem | disk, load, missing tool | fix what is yours, ask for the rest |
| Missing permission or secret | 401, 403, denied | leave it open and report it |

- Always pass `--diagnosis`. Say what failed, what must change, with paths, and how to prove it. Name the design decision when findings keep returning to one weak design.
- Retries run out because each audit round finds something new: collect the earlier findings into one diagnosis.
- A second block with the same cause: the diagnosis or the cause was wrong. Look again, do not resend it.
- An imported slug ignores later edits to its file. A changed order needs a new slug or the user's call.

## 5. Delivered is not done

For each delivered PR:

- CI passes (`genba checks` or `gh pr checks <number>`). A local gate can pass because of tools only this host has. Reproduce with those off `PATH`.
- It merges into its base. Compare open PR pairs without touching the checkout, and report conflicting pairs and stacked PRs:

  ```sh
  git merge-tree --write-tree --name-only origin/<branch-a> origin/<branch-b>
  ```

- Line without an audit station: read the diff and the decision entry. Check its facts and timestamp.
- Fixing a PR branch needs the grant from section 1. Force push only with `--force-with-lease`.

## 6. Fix the factory

1. Reproduce the bug and name its cause with `file:line`.
2. Pick the route:
   - Blocks the run: fix now, in its own worktree.
   - Does not block: write an order with [create-order](../create-order/SKILL.md) when the user asks, else record it in `issues/` or the report.
3. Fix with a regression test that fails before and passes after. Follow the repo rules: checks, one decision entry, commit format.
4. Deliver as the grant allows. After a push, check CI.
5. Make the fix live before the rerun. Roles and lines reach only worktrees created from a base that has them. Code needs a build, install and daemon restart. `genba stop` clears Cell history and the watch workspace: ask first.
6. Rerun the blocked order, then confirm the cause is gone. A fix on the base can conflict with open order branches: check them.

## 7. Report

- Table: order, PR, CI, blocks and who cleared them.
- Merge order, conflicting pairs, stacked PRs.
- Decisions you took that the orders did not, so the user can review them.
- Pushes, force pushes and other actions taken under the grant.
- What is not live yet (binary, daemon, unmerged fixes), open incidents and unfixed problems with a next step.
- Say what you did not check.

Save host traps and user preferences to your memory when you have one. Product knowledge goes to the repo.

## Hard rules

- Never claim a fix works without a run that shows it.
- Never run `genba operator ...`: those verbs are for agents inside a station.
- Never skip a station, weaken a check or edit a delivered result to make an order pass.
- Kill processes or delete files only when you proved this run created them and nothing uses them. Otherwise ask.
- Never read or print secrets. Personal or sensitive data seen anywhere: stop everything and tell the user.
- Never commit run artifacts: `.genba-local/`, worktrees, logs, evidence.
