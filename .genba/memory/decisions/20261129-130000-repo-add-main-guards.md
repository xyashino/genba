---
scope: repo
summary: Guard main against defects that stall the factory
why: CI skipped main and stacked PRs, fakes hid a real gh failure, and a stale binary went unnoticed
---

- CI runs on pushes to main and on every PR, stacked ones too
- PRs also run `nitpick:check` over base..head; a push to main adds nothing to judge
- `main` protection is a repo setting: PR plus `verify` check, admins included, no required approvals (solo repo)
- `genba test pr` also updates the PR and andon issue on the real forge; not in CI, needs a write token and leaves both to close
- `doctor` compares binary sources between build commit and HEAD; commit ids alone would warn on docs commits and turbo cache hits
- New rule `testing-recovery`
