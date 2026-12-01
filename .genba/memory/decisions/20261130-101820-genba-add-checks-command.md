---
scope: genba
summary: Show CI results of delivered PRs with genba checks
why: A PR that failed GitHub CI still looked delivered, and nothing showed its failing checks
---

- `genba checks [--json]` lists each delivered order with a PR: slug, PR URL and `passing`, `failing`, `pending` or `none`
- A failing row names its failed checks; a PR whose lookup fails shows `unknown` with the error and the other rows still print
- Exit code is non-zero when any row is `failing` or `unknown`, else 0; no order status changes
- `ForgePort.getPrChecks` reads `statusCheckRollup` on `gh` and the head pipeline jobs on `glab`, skipping skipped and retried glab jobs
- `genba queue` makes no forge calls
