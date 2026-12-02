---
scope: repo
summary: Fix defects that stalled the factory and filled /tmp
why: Retries could not report or reword commits, gh edits failed, andon issues duplicated, and test temp files filled the RAM disk
---

- `requireDiff` counts changes since the order base, so a retry on finished work can report
- Each write station owns one checkpoint commit; retries amend it, other commits stay untouched
- Push records the pushed commit; force-with-lease allows an amended branch only over genba's own push
- GitHub PR and issue updates use `gh api`; `gh pr edit` 2.46 fails on Projects (classic)
- Andon issue lookup matches the body marker without the label filter
- All repo lines run `bun run nitpick:check` in the quality gate
- Vitest runs get one temp root, removed at teardown; turbo passes `TMPDIR` through
