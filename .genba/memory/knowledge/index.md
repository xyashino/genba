---
title: Genba Knowledge Index
summary: Memory layout and entry map for boundaries, cell runtime, orders, forge delivery and dream
paths:
  - apps/**
  - packages/**
sources:
  - docs/architecture.md
  - docs/boundaries.md
  - .genba/memory/decisions/20261129-215700-genba-add-brain-wiki.md
verifiedAt: ab2abba
---
# Genba Knowledge

Compiled current truth for agents working on this repo. Follow context links between pages and evidence links to `docs/`, `.genba/memory/decisions/`, and source files.

| Folder | Question it answers |
| :--- | :--- |
| `knowledge/` | How does it work now? |
| `notes/` | What single fact should I remember? |
| `sessions/` | What happened in a run? |
| `decisions/` | Why was this approach chosen? |

Only `knowledge/` pages are listed in prompts: search the other folders. They appear with their first file.

## Pages

- [Boundaries and Tooling](./boundaries-and-tooling.md) - Import walls, lint/test pitfalls, test cleanup, nitpick rules and hooks, Windows paths, build stamp, and `genba update`
- [Cell Runtime and Guards](./cell-runtime-and-guards.md) - Worktrees, checkpoint commits, `ROLE.md` guards, mechanic config, run archiving, and `genba clean`
- [Order Lifecycle and Factory](./order-lifecycle.md) - Parent gating, cancel cascade, incident rerun feedback, `sync`, `checks`, and `stats`
- [Forge Delivery and Safety](./forge-delivery-and-safety.md) - Order file removal, PR templates, Andon handoff, secret scanning, and GitHub/GitLab CLI quirks
- [Memory and Dream Consolidation](./memory-and-dream.md) - Memory layers, knowledge indexing, `kaizen`, `genba dream` cleanup, and `doctor` checks
