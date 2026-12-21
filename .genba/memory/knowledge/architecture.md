---
title: Architecture and Tooling
summary: Single-binary layout, package dependency graph, ESLint walls, lint/test/nitpick gotchas, Windows paths, and genba update
paths:
  - apps/genba/**
  - packages/**
  - .nitpick/**
  - turbo.json
sources:
  - apps/genba/package.json
  - apps/genba/eslint.config.mjs
  - packages/factory/eslint.config.mjs
  - packages/cell/eslint.config.mjs
  - turbo.json
  - apps/genba/src/cli/commands/update.ts
  - .genba/memory/decisions/20261127-233315-docs-update-runtime-package-boundaries.md
  - .genba/memory/decisions/20261128-181935-genba-isolate-operator-from-cell.md
  - .genba/memory/decisions/20261130-103019-genba-fix-cached-build-stamp.md
  - .genba/memory/decisions/20261130-221410-genba-fix-windows-paths-quoting.md
  - .genba/memory/decisions/20261130-232729-genba-add-update-command.md
  - .genba/memory/decisions/20261201-002224-nitpick-simplify-rule-files.md
  - .genba/memory/decisions/20261205-150321-repo-add-forge-package.md
  - .genba/memory/decisions/20261205-222221-genba-wire-cell-git-to-forge.md
  - .genba/memory/decisions/20261214-202000-genba-add-cli-services-and-router.md
  - .genba/memory/decisions/20261217-212700-genba-extract-procedure-schema-engine.md
  - .genba/memory/decisions/20261217-213755-genba-add-typed-hono-adapter.md
  - .genba/memory/decisions/20261217-214549-genba-extract-bootstrap-transport.md
  - .genba/memory/decisions/20261217-215400-genba-clean-factory-layer-boundaries.md
  - .genba/memory/decisions/20261214-221200-runners-extract-runners-package.md
  - .genba/memory/decisions/20261217-221400-runners-add-mode-capabilities.md
  - .genba/memory/decisions/20261217-222628-runners-add-runtimes-models-exec.md
  - .genba/memory/decisions/20261219-221000-runners-replace-herdr-launcher.md
  - .genba/memory/decisions/20261220-120933-ci-add-release-workflow.md
  - .genba/memory/decisions/20261220-150955-repo-add-subpath-imports.md
  - .github/workflows/release.yml
  - scripts/install-release.sh
  - packages/runners/package.json
  - packages/eda/package.json
  - packages/factory/src/adapters/eda/event-bus.adapter.ts
  - .genba/memory/decisions/20261220-213800-genba-add-factory-events-outbox.md
  - .genba/memory/decisions/20261221-215150-runners-add-interactive-launch-profiles.md
  - .genba/memory/decisions/20261221-220520-genba-add-herdr-template-compiler.md
verifiedAt: 30bc41c
---

# Architecture and Tooling

See [Index](./index.md), [Runtime & Domain Boundaries](./boundaries.md), and [Migration Plan](./migration.md).

## Packaging Model (Option 1: Single Binary + Layered Packages)

Rule: **`apps/` = deployable entrypoints** (never import another app's `src/`); **`packages/` = isolated runtime and domain libraries** enforced by `package.json` dependencies.

Why Hono Factory lives in `packages/factory`:

1. **Single binary distribution**: `apps/genba` compiles (`bun build --compile`) into one `genba` binary covering CLI, Factory (`__daemon`), Cell (`__cell`), pane executor (`__exec`), and `operator`.
2. **Zero-port `--once` mode**: `genba run --once` imports `@repo/factory/embedded` and calls Hono `app.request()` against `:memory:` SQLite — no extra binary, no TCP port, same HTTP contracts.
3. **Hard runtime isolation**: `packages/factory` and `packages/cell` never import each other.

## Workspace Layout

### `apps/` (1 active, 2 planned)

Only `apps/genba` exists; `apps/hub` and `apps/web` are planned ([Migration Plan](./migration.md) phases 5-6).

| App          | Artifact                       | Responsibility                                                                                                            |
| :----------- | :----------------------------- | :------------------------------------------------------------------------------------------------------------------------ |
| `apps/genba` | Single compiled `genba` binary | Thin shell: `bin.ts` lazy dispatch, human CLI, `genba operator` client, built-in line templates, `--once` composition     |
| `apps/hub`   | Optional `genba-hub` server    | Standalone multi-factory Hono server: registry, read projections, SSE fan-out, command outbox (never embedded in `genba`) |
| `apps/web`   | Optional supervisor Web UI     | Single frontend targeting `apps/hub` or local Factory loopback                                                            |

### `packages/` (Layered Modules)

| Layer                | Package                                                                    | Responsibility                                                                                                                                                                                                                                                                         |
| :------------------- | :------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **0: Kits & OS**     | `packages/contract-kit`                                                    | Shared Zod contract and HTTP reply helpers                                                                                                                                                                                                                                             |
| **0: Kits & OS**     | `packages/sqlite-kit`                                                      | `bun:sqlite` + Drizzle client and embedded migrations                                                                                                                                                                                                                                  |
| **0: Kits & OS**     | `packages/eda`                                                             | RxJS event-driven bus (`createEda`) with per-subscriber error isolation; depends only on `rxjs`                                                                                                                                                                                        |
| **0: Kits & OS**     | `packages/prompt`                                                          | Typed frontmatter + Handlebars renderer (`stage: sync`, `stage: runtime`)                                                                                                                                                                                                              |
| **0: Kits & OS**     | `packages/host`                                                            | OS primitives & ports: `fs`, `lock`, `pid-file`, `process/spawn`, `process/self`, `clock`, `herdr-workspaces`                                                                                                                                                                          |
| **0: Kits & OS**     | `packages/forge`                                                           | Unified git + gh/glab client (`createForge` with `markers: { prefix, issueLabel }`; subpaths `client`, `body`, `cli`, `git`, `gh`, `glab`, `detect`, `types`); needs only `@repo/host`                                                                                                 |
| **0: Kits & OS**     | `packages/runners`                                                         | Headless and interactive runner adapters, `RunnerCatalogPort` (`runtimes`, `models`, `interactiveLaunch`), `RunnerPort`, `exec`, `pane-exec` (`runPaneSpec`), and `childEnvOf`; needs only `@repo/host` and `zod`                                                                      |
| **1: Shared Domain** | `packages/contracts`                                                       | Unified wire schemas (`orders`, `jobs`, `incidents`, `operator`, `factory`, `hub`, `enums`)                                                                                                                                                                                            |
| **1: Shared Domain** | `packages/line`                                                            | Pure blueprint & shared conventions: `line`, `stations`, `order`, `manifest`, `branch`, `cells`, `runtime-paths`, `timeline`, `memory`, `secrets` (zero IO)                                                                                                                            |
| **2: Runtimes**      | `packages/factory`                                                         | Local control plane: Hono server (`app.ts`, `start.ts`), `embedded.ts`, Drizzle SQLite store, pure scheduler (`domain/schedule.ts`), procedures, Cell supervisor & cell homes                                                                                                          |
| **2: Runtimes**      | `packages/cell`                                                            | Worker runtime: Cell loop, worktree lifecycle & changeover hooks, stations (`operator`, `inspection`, `mechanic`, `deliver`, `escalate`, `memory`), `ROLE.md` guards, adapters, git and gh/glab PR/andon via `@repo/forge`, runners via `@repo/runners`, read-only `@repo/cell/probes` |
| **Tooling**          | `packages/nitpick`, `packages/eslint-config`, `packages/typescript-config` | Optional AI rules/skills checker (never imported by `apps/genba`, `factory`, or `cell`) and shared configs                                                                                                                                                                             |

## Package Dependency Graph & Forbidden Edges

```mermaid
flowchart LR
  WEB["apps/web"] --> CTR["packages/contracts"]
  HUB["apps/hub"] --> CTR
  HUB --> CK["packages/contract-kit"]
  HUB --> SQ["packages/sqlite-kit"]

  GENBA["apps/genba\n(thin CLI + bin.ts)"] --> FAC["packages/factory"]
  GENBA --> CEL["packages/cell"]
  GENBA --> LIN["packages/line"]
  GENBA --> HST["packages/host"]
  GENBA --> CTR
  GENBA --> RUN["packages/runners"]

  FAC --> LIN
  FAC --> HST
  FAC --> CTR
  FAC --> CK
  FAC --> SQ
  FAC --> EDA["packages/eda"]

  CEL --> LIN
  CEL --> HST
  CEL --> CTR
  CEL --> PRM["packages/prompt"]
  CEL --> FRG["packages/forge"]
  CEL --> RUN["packages/runners"]

  FRG --> HST
  RUN --> HST

  LIN --> CTR
  LIN --> CK
```

Hard walls (ESLint + `package.json`):

- `packages/factory` never imports `packages/cell`, `packages/prompt`, `git`, `forge`, or AI runners (`packages/factory/eslint.config.mjs`); `domain/` stays pure; `application/` and `db/` never import Hono, adapters, `rxjs`, or `@repo/eda`.
- `packages/cell` never imports `packages/factory`, `packages/sqlite-kit`, or `apps/genba` (`packages/cell/eslint.config.mjs`); `domain/` stays pure with zero node/bun IO.
- `packages/line` never imports `packages/host`, `packages/sqlite-kit`, `packages/factory`, or `packages/cell` (pure domain, zero IO).
- `apps/genba/src/cli/` never imports `@repo/factory/**`; `apps/genba/src/operator/` never imports `@repo/cell/**` or `@repo/factory/**` (`apps/genba/eslint.config.mjs`).
- `apps/hub` never imports `packages/factory`, `packages/cell`, or `packages/line`.
- `apps/web` never imports runtime packages (only `packages/contracts`).
- `apps/genba`, `packages/factory`, and `packages/cell` never depend on `packages/nitpick`.
- `packages/factory`, `packages/line`, `apps/hub`, and `apps/web` must not depend on `@repo/forge`. `packages/cell` uses `@repo/forge` for git and gh/glab PR/andon wiring with `markers: { prefix: 'genba', issueLabel: 'andon' }` ([boundaries](./boundaries.md#git--forge-ownership)).
- `packages/runners` depends only on `@repo/host` and `zod` — never on `@repo/forge`, `@repo/line`, `@repo/prompt`, `@repo/factory`, or `@repo/sqlite-kit`. `packages/factory` and `packages/line` stay free of `@repo/runners` and `@repo/cell`.

## Inside Each Module

### `packages/factory`

```text
packages/factory/src/
├── domain/                 # Pure scheduling, retry/escalation & waiting-on rules (schedule.ts, waiting-on.ts)
├── db/                     # Drizzle schema, client, embedded SQLite migrations
├── application/
│   ├── core/               # context, errors, procedure, lines loader, pagination, schema/zod
│   ├── ports/              # store.port, auth.port, event-bus.port
│   ├── services/           # cells/ (supervisor, cell-homes), orders/ (apply-decision, requeue-job, settle-job, cancel-queued-descendants)
│   └── procedures/         # cells/, factory/, incidents/, jobs/, orders/
├── adapters/
│   ├── auth/               # token-auth.adapter.ts
│   ├── eda/                # event-bus.adapter.ts (@repo/eda + SQLite outbox)
│   ├── memory/             # event-bus.adapter.ts (in-memory EventBus)
│   ├── sqlite/             # store.ts
│   └── hono/               # routes, middlewares, error-handlers
├── bootstrap/              # transport.ts: createFactoryCore() + createTransport() composition root
├── config.ts               # Limits and timings
├── app.ts                  # createApp() + FactoryApp: chained Hono router + middleware
├── start.ts                # startFactory(): loopback Bun.serve + supervisor
└── embedded.ts             # createEmbeddedFactory(): :memory: SQLite + app.request()
```

- Procedures never touch Hono; return `{ code }` or throw `BaseError`. Only `events.route.ts` streams. Use `StorePort`, not Drizzle directly.
- Procedure engine (`core/procedure.ts`) is schema-agnostic (`ProcedureSchema`, `createProcedureFactory`; ESLint forbids `zod`, `zod/*`, `./schema/**`); `withZodSchema` (`core/schema/zod.ts`) adapts `@repo/contract-kit` contracts with compile-time output checks.
- `honoAdapter` (`adapters/hono/adapter.ts`) is generic over `AnyZodProcedure` (`ContractHonoInput`, `ProcedureJsonResponse`), and `createApp()` chains `.route(...)` mounts to export typed `FactoryApp` for `hc<FactoryApp>`.
- HTTP tests: `packages/factory/test/blackbox/`, via `app.request()`.

### `packages/cell`

```text
packages/cell/src/
├── domain/                 # Role parsing, guidance, memory check, pr-body, pr-template, quota, herdr-template
├── builtin/                # Built-in ROLE.md templates (builder, doctor, kaizen, mechanic, planner)
├── ports/                  # git, forge, operator, loopback-api
├── adapters/
│   ├── forge/              # gh / glab router + auth/PR probes
│   ├── operator-endpoint/  # per-job loopback server for `genba operator`
│   └── http/               # loopback-api client talking to Factory
├── runtime/
│   ├── loop.ts             # Claim -> run -> archive -> report
│   ├── worktree.ts         # Order worktree lifecycle & changeover hooks
│   ├── station-operator.ts # Agent run + operator verbs
│   ├── station-inspection.ts
│   ├── station-mechanic.ts
│   ├── mechanic-agent.ts   # Line mechanic, else repo config's
│   ├── station-memory.ts   # Pre-deliver in-MR kaizen auto-update
│   ├── station-deliver.ts  # PR, or Draft PR + Andon Issue
│   ├── guard-validator.ts  # Live ROLE.md guards
│   ├── prompt.ts           # ROLE.md footer: inputs, outputs, verbs
│   └── main.ts             # `genba __cell` composition root
└── probes.ts               # Narrow read-only probes, role/guidance helpers & herdr template compiler for CLI
```

Exports `@repo/cell/main`, `@repo/cell/loop`, `@repo/cell/deps`, `@repo/cell/probes`.

### `apps/genba`

```text
apps/genba/src/
├── builtin/                # Embedded line templates: lines/*.yml (`with { type: 'text' }`)
├── domain/                 # detect-project.ts, exit-codes.ts
├── operator/               # `genba operator <verb>` zero-state client + exit mapping
├── standalone/             # `genba run --once` and `genba rebase` wiring (@repo/factory/embedded + @repo/cell)
├── cli/
│   ├── commands/           # checks, clean, daemon, doctor, incidents, init, orders, sync, test, update, watch-full
│   ├── services/           # cleaner, concurrency, doctor-probes, factory-queries, orders-reader, timeline-reader
│   ├── context.ts, daemon-link.ts, main.ts, output.ts
└── bin.ts                  # Dynamic `await import(...)` dispatch keeping `genba operator` light
```

- Mutating execution (`spawnRunner`, worktree writes, `publishPr`) stays in `packages/cell` runtime; read-only probes (`probeRunners`, `git.remoteUrl`, `forge.checkAuth`) come via `@repo/cell/probes`.

## Lint, Test & Nitpick Gotchas

- ESLint flags `as unknown as` (`no-restricted-syntax`) with `--max-warnings 0`; build real or partial adapters in tests.
- Deep internal imports (`../../` or deeper) use `package.json` subpath imports (`"#*": "./src/*"`) in `apps/genba`, `packages/factory`, `packages/cell`, `packages/forge`, and `packages/host`; keep sibling `./` and cross-package `@repo/*` as-is. Do not add `@/*` `tsconfig.json` `paths` (breaks consumer `tsc --noEmit` on exported TS sources).
- `tsconfig.json` in `apps/genba`, `packages/cell`, and `packages/factory` sets `allowImportingTsExtensions: true` and `rewriteRelativeImportExtensions: false` (all `noEmit: true`) to avoid `TS2877` on `#.../*.ts` imports.
- ESLint `no-restricted-imports` gitignore-style `group` patterns treat leading `#` as a comment; escape as `\\#` (e.g., `'\\#adapters/**'`) when mirroring relative walls.
- `packages/cell` and `apps/genba` Vitest both transform `.md` text imports (`packages/cell/vitest.config.ts`).
- CI has no runner CLIs (`claude`, `herdr`). Tests [must not probe PATH](../notes/testing/no-runner-clis-in-ci.md): use `installStub` or `createRunnerCatalog(async () => true)`.
- `.agents/`, `.claude/`, `.cursor/`, `AGENTS.md`, `CLAUDE.md`, `.mcp.json` are gitignored and generated from `.nitpick/` via `bun run nitpick:sync`.
- Commit-msg hook runs `bun run nitpick:check` (sync state, strict `rich-commit`, 1 new `.genba/memory/decisions/` ADR per non-decisions commit). Genba commits [skip hooks](../notes/git/genba-commits-skip-hooks.md); PR CI enforces <=1 new ADR per commit.
- Prose rules live in `.nitpick/rules/<group>.md` (`1. (A|O|D|I) text`), mapped by `.nitpick/config.ts`. `.genba/roles/builder.md` and `doctor.md` use `rules: ['*']`.
- `bun run ci:verify` runs Prettier, ESLint, TypeScript, Vitest, and single-binary build.
- Vitest uses one temp root per run (`packages/host/src/__tests__/support/temp-root.ts`); `turbo.json` passes `TMPDIR`. Signal handlers SIGKILL descendants and clean temp root on SIGINT/SIGTERM.

## Windows Paths and Quoting

- Use `toPosixPath` and `isEscapingPath` from `@repo/line/runtime-paths` for prompt paths and path guards.
- Detect compiled binary with `isCompiledEntry` (`packages/host/src/process/self.ts`): virtual root `/$bunfs/` on POSIX, `B:/~BUN/` on Windows.
- `operatorCommandOf` quotes per platform (`packages/cell/src/runtime/prompt.ts`): double quotes on Windows, single elsewhere.

## Build Stamp & `genba update`

- Binary embeds `git rev-parse HEAD` as `GENBA_BUILD_COMMIT` and checkout root as `GENBA_SOURCE_DIR` (`apps/genba/package.json`).
- Release workflow (`.github/workflows/release.yml`) triggers on `v*` tags (dry-run on `workflow_dispatch`), builds `linux-x64`, `linux-arm64`, `darwin-arm64`, `darwin-x64`, and `windows-x64.exe` with Bun 1.4.4, defines `GENBA_SOURCE_DIR=""` (no CI checkout path), smoke-checks native targets (`--help`), and publishes binaries with two-space `SHA256SUMS` matching `scripts/install-release.sh` (which installs POSIX targets: `linux-x64`, `linux-arm64`, `darwin-arm64`, `darwin-x64`).
- `@repo/genba#build` sets `cache: false` in `turbo.json`: [keep it uncached](../notes/build/genba-build-uncached.md) so unchanged-tree commits do not replay old stamp.
- `genba update [--repo <path>] [--force] [--no-restart]` runs `git pull --ff-only`, `bun install --frozen-lockfile`, `bun run build` in checkout (`--repo`, else `GENBA_REPO`, else `GENBA_SOURCE_DIR`), then atomically replaces binary via `<target>.new`.
- Refuses source run, dirty checkout, or non-`main` branch (`--force` overrides branch and forces rebuild when `HEAD` matches). Idle daemon restarts at saved cell count; busy cells keep old daemon unless `--force`.
