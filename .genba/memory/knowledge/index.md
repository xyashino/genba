---
title: Genba Knowledge Index
summary: Single engineering reference map for architecture, boundaries, lines, orders, forge delivery, and memory
paths:
  - apps/**
  - packages/**
  - docs/README.md
  - .nitpick/**
sources:
  - docs/README.md
  - .nitpick/entry.md
  - packages/cell/src/runtime/station-operator.ts
verifiedAt: 5d54aa0
---

# Genba Knowledge

Single compiled engineering reference for `genba`. [docs/README.md](../../../docs/README.md) keeps user intro and glossary; pages here hold full technical detail, pitfalls, and invariants.

| Folder       | Question it answers                      |
| :----------- | :--------------------------------------- |
| `knowledge/` | How system works now                     |
| `notes/`     | What single fact or pitfall to remember  |
| `decisions/` | Why choice was made (one ADR per change) |

Only `knowledge/` pages appear in `## Memory` prompts; search `notes/` and `decisions/` on demand.

## Pages

- [Architecture and Tooling](./architecture.md) - Single-binary model, workspace layout, package graph, ESLint import walls, nitpick/test/build pitfalls, Windows paths, `genba update`
- [Runtime & Domain Boundaries](./boundaries.md) - Orthogonal axes, worktree ownership, ownership matrix, `@repo/forge` split, topology, seam contracts, hard invariants
- [Lines, Roles, and Cell Runtime](./lines-and-roles.md) - `.genba/config.json`, lines, `ROLE.md` contract, live guards, `--once`, mechanic/doctor, operator verbs, run archiving, `genba clean`
- [Forge Delivery and Safety](./forge-delivery-and-safety.md) - PR/MR template grammar, delivered body, human edits, size limits, blocked handoff, secret scanning, `gh`/`glab` quirks
- [Order Lifecycle and Factory](./order-lifecycle.md) - Parent gating, cascade cancel, incident rerun feedback, `genba sync`, `genba checks`, `genba rebase`, `genba stats`, events outbox and SSE replay
- [Memory and Kaizen](./memory-and-kaizen.md) - Memory layers, `manifest.memory` flags, prompt injection, in-MR `kaizen` auto-update, `genba doctor` checks
- [Migration Plan](./migration.md) - Phased port status from `software-factory`
