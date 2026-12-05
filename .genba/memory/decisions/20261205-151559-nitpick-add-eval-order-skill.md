---
scope: nitpick
summary: Add eval-order skill for blind A/B comparison of order variants
why: Lines, models, role prompts and rules need a repeatable A/B check on real runs, judged blind, not by eye
date: 2026-12-05
sources:
  - docs/lines-and-roles.md
  - .genba/memory/decisions/20261205-143106-genba-add-local-run-flags.md
  - packages/line/src/line.ts
  - packages/cell/src/runtime/station-deliver.ts
tags: [nitpick, skills, eval]
---

- Adds repo skill `eval-order` under `.nitpick/skills/eval-order/`, registered in `.nitpick/config.ts`
- Activation is explicit only: "use eval-order", "compare lines", "eval this order"
- Runs two variants with `genba run --once --no-deliver --slug <slug>-eval-a|b --base <pinned-sha>`; nothing is pushed
- Recipes 1, 2 and 4 pass one pinned base SHA to both runs; step 3 stops before judging when `baseSha` differs
- Recipe 3 (rules or memory) compares `--base origin/main` with `--base eval/<name>`; step 3 exempts it
- Judge gets one shared rules SHA in recipes 1, 2, 4; in recipe 3 each candidate gets its own `baseSha` rules, so blindness is weaker there
- Judge reads tracked `.nitpick/rules/` coding, typescript and testing at that SHA; decision-log and rich-commit are inline in config, so unchecked
- Judge's read-only and blind rules hold by instruction only: Explore has Bash, so git metadata stays reachable
- Single read-only role runs the whole line: `planner` on `feature` only; `doctor` is not covered (its `audit.md` is outside the readable run files)
- The 1-station drop rests on reading `sourceOf` (station-deliver.ts:54-66), which returns empty for undeclared outputs; not run
- Changes from the order: 1-station single-role recipe replaced, owner-accepted
- Recipe 3 pins A to a resolved `origin/main` SHA; judge copies redact variant names before judging
- Newest slug match wins in step 3; the report names that folder id
- Scratch branch and worktree cleanup is offered, never automatic
- Generated `.agents/skills/eval-order/` comes from `bun run nitpick:sync`; no CLI code changed
