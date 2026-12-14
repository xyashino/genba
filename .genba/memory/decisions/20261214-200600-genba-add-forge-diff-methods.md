---
scope: genba
summary: Add mergeBaseOf, patchBetween, and statBetween to forge GitClient
why: Cell GitPort gained diff and merge-base methods on main after forge split
date: 2026-12-14
---

- Add DiffStat type and mergeBaseOf, patchBetween, statBetween to GitClient
- Implement the three methods in createGitClient and list them in client tests
