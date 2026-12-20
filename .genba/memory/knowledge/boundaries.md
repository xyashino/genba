---
title: Runtime & Domain Boundaries
summary: Orthogonal axes, worktree ownership, ownership matrix, git/forge split, topology, seam contracts, and hard invariants
paths:
  - packages/factory/**
  - packages/cell/**
  - packages/line/**
  - packages/forge/**
  - packages/runners/**
  - apps/genba/**
sources:
  - packages/factory/src/domain/schedule.ts
  - packages/cell/src/runtime/loop.ts
  - packages/cell/src/runtime/worktree.ts
  - packages/line/src/branch.ts
  - packages/runners/src/child-env.ts
  - packages/forge/src/git.ts
  - .genba/memory/decisions/20261204-000823-genba-isolate-agent-env-and-tokens.md
  - .genba/memory/decisions/20261205-222221-genba-wire-cell-git-to-forge.md
  - .genba/memory/decisions/20261219-231238-genba-add-conventional-order-branches.md
  - .genba/memory/decisions/20261220-131014-genba-add-daemon-auto-port.md
  - .genba/memory/decisions/20261220-135639-genba-add-cell-resource-leases.md
  - packages/host/src/process/port-lease.ts
  - packages/line/src/runtime-paths.ts
  - packages/factory/src/application/services/cells/supervisor.ts
  - packages/cell/src/runtime/context.ts
verifiedAt: 723e17b
---

# Runtime & Domain Boundaries

See [Index](./index.md) and [Architecture and Tooling](./architecture.md).

## Two Orthogonal Axes

```text
Infrastructure Axis                         Work Axis
-------------------                         ---------
Hub (0..1, optional, multi-repo)            Line (static YAML blueprint, zero state)
 +-- Factory (1 per repo, Hono + SQLite)    Plan (optional batch of 1..N Orders via planId)
      +-- Cell (0..N, herdr workspace)       +-- Order (OWNS 1 branch + 1 worktree + 1 PR)
                                                  +-- Step (1 per station in Line)
                                                       +-- Job (1 attempt) --claimed by--> Cell
```

## Worktree & Workspace Ownership

- **Cell = `herdr` workspace (`cell-1..N`)**: reusable worker slot (1 process, 1 workspace, 1 timeline). Never owns a worktree across jobs.
- **Order = git worktree + branch + PR**: `.worktrees/<slug>/` on `<type>/<slug>` (or `genba/<slug>` when `type` is omitted). Created on first station, reused across stations and Cells, reset only on `restart_from_scratch`, removed on `deliver`.
- **Line / Plan / Job != worktree**: Lines are static blueprints; Plans group `1..N` Orders (parallel or stacked via `parentSlug`); Jobs of an Order share its worktree so commits flow between stations.

## Ownership Matrix

| Entity / Runtime                       | Cardinality                               | Owns (Source of Truth)                                                                                                                  | Never Owns                                                                   | Talks To                                                              | Auth / Trust                                                                                                                         |
| :------------------------------------- | :---------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------- | :-------------------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------- |
| **Repo Manifest & Lines** (`.genba/`)  | Static config per repo                    | `config.json`, `lines/*.yml`, `roles/*.md`                                                                                              | Runtime state, DB, secrets, worktrees                                        | Read-only input to Factory, Cell, CLI                                 | Committed in git (no secrets)                                                                                                        |
| **Hub** (`apps/hub`, optional)         | `1` Hub : `N` Factories                   | Registry, read projections, SSE fan-out, command outbox                                                                                 | Scheduling, retries, Mechanic logic, SQLite, worktrees, git/forge, runners   | Inbound HTTPS from Factories & Web UI                                 | `hub_join` -> `hub_session`; `web_session`                                                                                           |
| **Factory** (`packages/factory`)       | `1` Factory : `1` repo (`127.0.0.1:<port>`) | Local SQLite DB, DAG & station/retry/escalation scheduler, Cell supervision, Hono HTTP/SSE API, embedded `:memory:` mode (`--once`)     | Running AI CLIs, mutating worktrees, `git`, `gh`/`glab`, `ROLE.md` execution | Loopback HTTP/SSE; optional outbound HTTPS to Hub                     | CLI bearer & `addr` in `$XDG_RUNTIME_DIR/genba/<repo hash>/` (`0600` in `0700`); per-Cell ephemeral bearer; rejects `Origin` & foreign `Host` |
| **Cell** (`packages/cell`)             | `0..N` per Factory (`1` active Job)       | `herdr` slot (`cell-<n>`), Order worktree & hooks during Job, station execution, `ROLE.md` rendering & live guards, `git` + `ForgePort` | SQLite writes, queue order, retry/escalation decisions, Hub credentials      | Factory loopback; child AI runner (loopback); `git` / GitHub / GitLab | Slot name `cell-<n>` + in-memory bearer                                                                                              |
| **Operator Client** (`genba operator`) | Zero-state CLI inside station             | Verb parsing, single POST to Cell loopback                                                                                              | State transitions, DB/Factory/Hub/Forge calls                                | Cell loopback (`$GENBA_OPERATOR_URL`)                                 | Per-job `$GENBA_CYCLE_TOKEN`                                                                                                         |
| **Genba CLI** (`apps/genba`)           | Human entrypoint                          | Arg validation, `init`, `doctor` probes, Factory auto-start, `--once` wiring, table/JSON output                                         | Direct SQLite writes, scheduling, mutating execution                         | Factory loopback; read-only host probes                               | CLI bearer from user-private state folder                                                                                            |
| **Web UI** (`apps/web`, optional)      | Supervisor dashboard                      | Fleet, orders, Andon incidents, BFF session/CSRF                                                                                        | Direct DB access, process spawning, execution decisions                      | Hub or local Factory loopback                                         | `web_session` / loopback                                                                                                             |

One Factory per repo, state in `<repo>/.genba-local/`; CLI token (`cli-token`) and bound URL (`addr`) live in `$XDG_RUNTIME_DIR/genba/<repo hash>/` (else `~/.local/state/genba/<repo hash>/`), never in repo tree. Unset `GENBA_PORT` binds port `0` so concurrent repos auto-allocate distinct ports; explicit `GENBA_PORT` overrides. CLI and daemon must share `XDG_RUNTIME_DIR` to find token and `addr`.

## Git & Forge Ownership

- `packages/forge` (`@repo/forge`) owns git (`@repo/forge/git`) and unified gh/glab client (`createForge` with configurable `markers: { prefix, issueLabel }`, defaulting to `forge` and `issue`).
- `packages/cell` builds git and gh/glab PR/andon wiring (`adapters/forge/forge.ts`) on `@repo/forge` with `markers: { prefix: 'genba', issueLabel: 'andon' }`, keeping Genba-specific `Body.fit`, `secret-guard`, and `genba:andon` label/warning mapping in `packages/cell`.
- `packages/factory`, `packages/line`, `apps/hub`, and `apps/web` never depend on `@repo/forge`.

## Topology & Seam Contracts

```mermaid
flowchart TD
  CLI["genba CLI\n(apps/genba)"] -->|"loopback HTTP/SSE"| F["Factory\n(packages/factory: Hono + SQLite + Scheduler)"]
  L["Line & Role Blueprints\n(.genba/ + packages/line)"] -.->|"read-only spec"| F
  L -.->|"read-only spec"| C
  F -->|"spawns / kills"| C["Cell (herdr workspace)\n(packages/cell: 1 Job + 1 Runner + Guards)"]
  C -->|"claims, heartbeats, reports"| F
  C -->|"attaches to Order worktree\n(.worktrees/<slug>/)"| WT["Order Worktree\n(1 branch + 1 PR per Order)"]
  A["Wrapped AI CLI"] -->|"genba operator (loopback)"| C
  C -->|"git push + gh/glab\n(PR, Draft PR, Andon Issue)"| FG["GitHub / GitLab"]
  F -.->|"optional outbound sync + outbox"| H["Thin Hub\n(apps/hub, optional)"]
  W["Web UI\n(apps/web, optional)"] -.->|"HTTPS + SSE"| H
  W -.->|"direct loopback (no Hub)"| F
```

1. **Hub <-> Factory**: Factory is autonomous offline and owns all state transitions; Hub holds projections and remote command outbox.
2. **Factory <-> Cell**: Factory decides what runs next (`domain/schedule.ts`), persists state, supervises processes; Cell runs one Job and returns `JobOutcome`.
3. **Line -> Factory & Cell**: Line is pure config/domain with zero IO; Factory reads for scheduling, Cell reads for station execution.
4. **Standalone `--once`**: `createEmbeddedFactory()` runs Hono `app.request()` over `:memory:` SQLite with temporary Cell `once-<hex>` across the exact same seam.

## Prompt & Standards Split

- `packages/prompt` (`stage: runtime` / `stage: sync`): single Handlebars + typed frontmatter compiler.
- `packages/cell` renders `.genba/roles/*.md` (`stage: runtime`); init templates embed in `apps/genba` (`with { type: 'text' }`).
- `packages/nitpick` renders parameterized `rules/*.md` (`stage: sync`). Runtime packages never depend on `packages/nitpick`.

## Hard Invariants & Remaining Limits

1. **Allowlisted children**: every child (agent, check, changeover hook) receives only base env (`PATH`, `HOME`, locale, temp, XDG config, proxy/CA), its runner's auth vars, and `envAllowlist` names from `.genba/config.json`. Forge/cloud tokens (`GH_TOKEN`, `GITHUB_TOKEN`, `GITLAB_TOKEN`, `AWS_*`), `SSH_AUTH_SOCK`, and inherited `GENBA_*` never pass; explicit `env` overrides pass `GENBA_SLOT`, `GENBA_PORT_BASE`, `GENBA_DB_NAME` to all children (`resourceEnvOf`) plus `GENBA_OPERATOR_URL` and `GENBA_CYCLE_TOKEN` to agents only. `GENBA_CELL_TOKEN` and `GENBA_DAEMON_URL` stay stripped.
2. **Kill before requeue**: Factory confirms Cell and runner process group exit before reassigning a Job and releasing its resource lease.
3. **External caps**: Retry limits and model escalation enforced by Factory outside LLM.
4. **Offline autonomy**: Hub outage never stalls local Cells.
5. **Non-fatal forge escalation**: If `gh`/`glab` fails during Andon reporting, Incident still records locally with warning.

Remaining OS-user limit: agents still run as the same OS user as Factory (can read `$HOME`, `~/.config` credentials, and network); container or separate OS user is a future phase.
