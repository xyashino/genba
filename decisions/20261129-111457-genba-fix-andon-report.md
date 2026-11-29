---
scope: genba
summary: Make andon reports readable without the worktree
why: Auditor feedback flag replaced audit.md with a note pointing at local files, so issues lacked context
---

- Cell no longer advertises `verdict fail --feedback`; `audit.md` becomes the feedback, flag still accepted
- Doctor and mechanic roles require self-contained reports: no `.cell/` paths, no operator commands
- Andon body adds work order and plain-language reason, drops empty diagnosis
