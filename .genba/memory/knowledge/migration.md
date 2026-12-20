---
title: Migration Plan
summary: Phased port status from software-factory into genba (phases 0-4 done, hub and web planned)
paths:
  - apps/**
  - packages/**
sources:
  - apps/genba/package.json
  - packages/factory/package.json
  - packages/cell/package.json
  - .genba/memory/decisions/20261127-151300-docs-add-genba-starter-docs.md
  - .genba/memory/decisions/20261130-015654-genba-add-stats-command.md
  - .genba/memory/decisions/20261220-131014-genba-add-daemon-auto-port.md
verifiedAt: a6930d7
---

# Migration Plan

See [Index](./index.md) and [Architecture and Tooling](./architecture.md).

Phased port order from `software-factory` — reuse battle-tested adapters/packages, rewrite only repo-first local engine and thin Hub bridge.

| Phase                                        | Scope                                                                                                                                              | Status      |
| :------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------- | :---------- |
| **Phase 0: Core Monorepo**                   | Turborepo, Bun catalog, `pr-ci.yml`, `contract-kit`, `sqlite-kit`, `prompt`, `nitpick`, `eslint-config`, `typescript-config`, `.nitpick/`          | **Done**    |
| **Phase 1: Unified Contracts & Domain Core** | `packages/contracts`, `packages/line`, built-in lines & `ROLE.md`, DAG, escalation                                                                 | **Done**    |
| **Phase 2: Built-ins & Adapters**            | Embedded lines/roles, ports, process/fs/git/runner/loopback adapters, `ForgePort` (`gh`/`glab`), `@repo/forge`, `@repo/runners`, SQLite migrations | **Done**    |
| **Phase 3: Local Engine & CLI**              | Local daemon (`127.0.0.1` auto-port), Cell runtime, live `ROLE.md` guards, `genba init`, CLI, single-binary packaging                              | **Done**    |
| **Phase 4: Yield Controls**                  | PR merge sync (`genba sync`), CI checks (`genba checks`); OEE `stats` removed in `8b00148`                                                         | **Done**    |
| **Phase 5: Optional Thin Hub**               | `apps/hub` (registry, read projections, SSE fan-out, command outbox)                                                                               | **Planned** |
| **Phase 6: Optional Web UI**                 | `apps/web` (RxJS EDA shell targeting Hub or local loopback)                                                                                        | **Planned** |
