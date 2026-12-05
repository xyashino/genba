---
scope: repo/forge
summary: Add @repo/forge package unifying git and gh/glab behind one client
why: One flat client without cell, factory or line coupling; secret scan stays in cell through beforePublish
date: 2026-12-05
---

- New workspace package `packages/forge` (`@repo/forge`) depends only on `@repo/host` (ProcessPort, FsPort)
  - Flat `createForge({ process, fs, config })` exposes git ops plus `publishPr`, `upsertIssue`, `getPrStatus`, `getPrChecks`, `checkAuth`
  - Remote calls route to `gh` or `glab` by origin host; `config.provider` and `config.host` override
- `config.beforePublish` runs before any forge CLI call, so `packages/cell` keeps its secret scanner
- PR and issue bodies are plain markdown strings; `<!-- forge:start -->` / `<!-- forge:end -->` keep text a person wrote outside the managed block
- Issue lookup uses the generic `<!-- forge:issue:<key> -->` marker in place of the andon marker
- Tests: git on temp repos, gh and glab on a scripted process stub; no real `gh`, `glab` or PATH probing
