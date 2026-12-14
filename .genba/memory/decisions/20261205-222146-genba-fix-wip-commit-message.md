---
scope: genba
summary: Give WIP checkpoint commits a change list
why: A bare WIP subject fails rich-commit in nitpick:check, so an order that escalated once could never pass its gate on rerun
date: 2026-12-05
sources: [packages/cell/src/runtime/station-deliver.ts, packages/cell/src/runtime/station-inspection.ts]
---

- Escalation and gate WIP commits now carry `- Checkpoint of unfinished work` under the subject
  - Old subject-only commits failed `rich-commit` and blocked add-eval-order-skill and rewire-cell-to-forge-package
- Checked with `nitpick:check` on an empty commit: old message fails rich-commit, new message does not
- No regression test: the e2e fixture never leaves the tree dirty at the gate
