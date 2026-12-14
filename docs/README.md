# Genba

Injectable autonomous software factory for any git repo. Wraps existing AI CLIs (`claude`, `codex`, `copilot`, `cursor`, `opencode`, `antigravity`) into repeatable production lines delivering verified Pull/Merge Requests — zero server required on day 1.

## Engineering Reference

All detailed architecture, runtime boundaries, lines/roles, delivery, and memory docs live in [.genba/memory/knowledge/](../.genba/memory/knowledge/index.md):

- [index.md](../.genba/memory/knowledge/index.md) — Knowledge map and folder roles
- [architecture.md](../.genba/memory/knowledge/architecture.md) — Monorepo layout, single-binary packaging, import walls, tooling
- [boundaries.md](../.genba/memory/knowledge/boundaries.md) — Ownership matrix, topology, seam contracts, hard invariants
- [lines-and-roles.md](../.genba/memory/knowledge/lines-and-roles.md) — Repo manifest, lines, `ROLE.md` guards, `--once`, archiving, `clean`
- [forge-delivery-and-safety.md](../.genba/memory/knowledge/forge-delivery-and-safety.md) — PR/MR templates, Andon handoff, secret scanning, `gh`/`glab` quirks
- [order-lifecycle.md](../.genba/memory/knowledge/order-lifecycle.md) — Parent gating, retries, incident resolution, `sync`, `checks`
- [memory-and-kaizen.md](../.genba/memory/knowledge/memory-and-kaizen.md) — Memory layers, `manifest.memory` flags, in-MR `kaizen`, `doctor` checks
- [migration.md](../.genba/memory/knowledge/migration.md) — Phased migration plan from `software-factory`

## Core Value

- **60-second injection**: `genba init` auto-detects stack, verify checks, rules, runners, and git forge -> writes `.genba/config.json`.
- **Repo-agnostic engine**: binary ships templates for Lines (`fast`, `standard`, `feature`) and roles (`planner`, `builder`, `doctor`, `mechanic`, `kaizen`); each repo owns its copies in `.genba/`.
- **Repo memory**: `.genba/memory/` holds committed knowledge pages, notes, and decision records. When `memory.autoUpdate` is enabled, `kaizen` updates memory inside the order MR before delivery.
- **Lower token waste**: Surgical role context, live `genba operator done` guards.
- **Forge-native**: Opens PR/MR on delivery; pushes WIP Draft PR + `genba:andon` Issue on escalation (`gh` / `glab`).
- **Optional Hub + Web UI**: Local Factory works standalone; `hub` is opt-in bridge for multi-machine browser visibility.

## Glossary

| Term | Meaning |
| :--- | :--- |
| **Genba** | Single compiled binary (`apps/genba`): CLI, `operator` client, and local Factory/Cell runtimes |
| **Factory** | Local control plane (`packages/factory`, Hono + SQLite, `127.0.0.1:7072`): owns queue, scheduling, retries, and Cell supervision for 1 repo |
| **Cell** | Disposable worker slot (`packages/cell`, `cell-1..N`, 1 `herdr` workspace): claims 1 Job at a time, attaches to the Order's worktree, runs 1 station |
| **Line** | Static workflow blueprint in `.genba/lines/` (`packages/line`) declaring changeover, agents, stations, and delivery rules |
| **Plan** | Optional batch/epic grouping `1..N` related Orders via `planId` (may form a `depends_on` / `parentSlug` DAG) |
| **Order** | Single deliverable unit of work moving through a Line; owns 1 git branch (`genba/<slug>`), 1 worktree (`.worktrees/<slug>/`), and 1 PR |
| **Step** | One station instance (`order_steps`) along an Order's Line, tracking attempts and feedback |
| **Job** | One concrete execution attempt (`jobs`) of a Step, claimed and executed by 1 Cell |
| **Role (`ROLE.md`)** | Executable agent contract (`rules`, `skills`, `outputs`, `guards`) compiled via `@repo/prompt` (`stage: runtime`) |
| **Andon / Incident** | Escalated blocker: opens WIP Draft PR + `genba:andon` Issue on GitHub/GitLab and frees Cell |
| **Mechanic** | Read-only AI triager attempting self-heal before escalating to human |
| **Hub** | Optional thin multi-factory bridge (`apps/hub`): outbound Factory registry, read projections, SSE fan-out, command outbox (zero execution logic) |
