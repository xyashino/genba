---
scope: genba/cli
summary: Add templates sync/ls commands and doctor drift check
why: Export .genba operators and roles to herdr-core templates without duplicating config truth
date: 2026-12-21
sources:
  - apps/genba/src/cli/commands/templates.ts
  - apps/genba/src/cli/services/doctor-probes.ts
  - apps/genba/src/cli/main.ts
tags: [cli, templates, herdr, doctor]
---

- Added `genba templates sync` and `genba templates ls` commands wired in `apps/genba/src/cli/main.ts`
  - Flags: `--line`, `--prefix`, `--dir`, `--prune`, `--dry-run`, `--json`
- Implemented `herdrTemplatesDirOf` resolution: `--dir` > `XDG_CONFIG_HOME` > `win32` `APPDATA` > `~/.config`
- Sync refuses to overwrite or prune hand-written templates without `generated_by: genba`
  - `--prune` scopes deletes to matching `genba_project` and `genba_line`
- Missing runner binaries emit warnings while still writing templates; unsupported interactive runners skip safely
- Added non-blocking `herdr templates` check in `genba doctor`
  - Passes silently when no templates for this project are synced
  - Warns when synced templates are stale or orphaned
