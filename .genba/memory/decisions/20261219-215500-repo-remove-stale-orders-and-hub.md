---
scope: repo
summary: Remove completed forge orders, unused hub contracts, sync README
why: Drop completed backlog files and speculative hub wire types, and align README with current packages and runners
date: 2026-12-19
tags: [cleanup, contracts, docs]
---

- Deleted completed `orders/rewire-cell-to-forge-package.md` and `orders/rewire-cell-git-to-forge.md`.
- Removed unused `packages/contracts/src/hub.contract.ts`, `HUB_COMMAND_KINDS`, `hubCommandKindSchema`, `HubCommandKind`, and Hub entries in `docs/README.md`.
- Updated `README.md` to drop broken `issues/README.md` link and list all current workspace packages.
