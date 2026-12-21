---
title: Lines, Roles, and Cell Runtime
summary: Repo manifest, lines, ROLE.md guards, worktrees, checkpoints, --once, operator verbs, archiving, and genba clean
paths:
  - .genba/config.json
  - .genba/lines/**
  - .genba/roles/**
  - packages/line/**
  - packages/cell/src/runtime/**
  - packages/cell/src/domain/role.ts
  - packages/cell/src/domain/guidance.ts
  - packages/cell/src/domain/herdr-template.ts
  - packages/cell/src/probes.ts
  - apps/genba/src/builtin/**
  - apps/genba/src/cli/commands/clean.ts
  - apps/genba/src/cli/commands/config.ts
  - apps/genba/src/cli/commands/doctor.ts
  - apps/genba/src/cli/main.ts
  - apps/genba/src/cli/services/cleaner.ts
sources:
  - packages/line/src/manifest.ts
  - packages/line/src/line.ts
  - packages/cell/src/domain/role.ts
  - packages/cell/src/domain/guidance.ts
  - packages/cell/src/domain/herdr-template.ts
  - packages/cell/src/probes.ts
  - packages/cell/src/runtime/context.ts
  - packages/cell/src/runtime/guard-validator.ts
  - packages/cell/src/runtime/local-run.ts
  - packages/cell/src/runtime/station-deliver.ts
  - packages/cell/src/runtime/station-inspection.ts
  - packages/cell/src/runtime/station-operator.ts
  - packages/cell/src/runtime/worktree.ts
  - packages/cell/src/runtime/mechanic-agent.ts
  - packages/cell/src/runtime/loop.ts
  - packages/runners/src/runner.port.ts
  - packages/runners/src/herdr-core.ts
  - packages/runners/src/routing.ts
  - apps/genba/src/cli/commands/clean.ts
  - apps/genba/src/cli/commands/config.ts
  - apps/genba/src/cli/commands/doctor.ts
  - apps/genba/src/cli/main.ts
  - apps/genba/src/cli/services/cleaner.ts
  - apps/genba/src/standalone/main.ts
  - apps/genba/src/standalone/rebase.ts
  - packages/line/src/branch.ts
  - packages/line/src/order.ts
  - packages/factory/src/application/services/cells/cell-homes.ts
  - .genba/memory/decisions/20261205-143106-genba-add-local-run-flags.md
  - .genba/memory/decisions/20261214-192809-genba-add-repo-wide-operators.md
  - .genba/memory/decisions/20261218-230709-genba-add-rebaser-role-and-rebase-line.md
  - .genba/memory/decisions/20261218-232530-genba-add-rebase-command.md
  - .genba/memory/decisions/20261219-213912-runners-clean-herdr-pane.md
  - .genba/memory/decisions/20261219-231238-genba-add-conventional-order-branches.md
  - .genba/memory/decisions/20261220-113456-genba-harden-crash-log-archiving.md
  - .genba/memory/decisions/20261220-115847-genba-add-config-versioning.md
  - .genba/memory/decisions/20261220-121145-genba-format-herdr-tab-names.md
  - .genba/memory/decisions/20261220-132127-genba-add-inspection-flaky-retries.md
  - .genba/memory/decisions/20261220-133511-genba-add-role-guard-checks.md
  - .genba/memory/decisions/20261220-142121-runners-clean-herdr-tab-on-deliver.md
  - .genba/memory/decisions/20261220-220459-runners-add-herdr-core-adapter.md
  - .genba/memory/decisions/20261220-225020-runners-add-herdr-space-tab-labels.md
  - .genba/memory/decisions/20261220-231918-runners-add-herdr-core-warm-retries.md
  - .genba/memory/decisions/20261221-170547-runners-add-herdr-core-event-bridge.md
  - .genba/memory/decisions/20261221-185835-runners-add-herdr-core-logs-tab.md
  - .genba/memory/decisions/20261221-190800-runners-remove-legacy-herdr.md
  - .genba/memory/decisions/20261221-191600-runners-rename-herdr-app-spaces.md
  - .genba/memory/decisions/20261221-185327-genba-simplify-herdr-config.md
  - .genba/memory/decisions/20261221-213500-genba-require-herdr-core.md
  - .genba/memory/decisions/20261221-213702-runners-add-blocked-agent-detection.md
  - .genba/memory/decisions/20261221-214205-runners-add-idle-nudge-and-warm-send.md
  - .genba/memory/decisions/20261221-220520-genba-add-herdr-template-compiler.md
verifiedAt: 30bc41c
---
# Lines, Roles, and Cell Runtime

See [Index](./index.md), [Forge Delivery and Safety](./forge-delivery-and-safety.md), [Order Lifecycle and Factory](./order-lifecycle.md), and [Memory and Kaizen](./memory-and-kaizen.md).

## Repo Manifest (`.genba/config.json`)

Target repos own `.genba/config.json` and `.genba/lines/<name>.yml`; `.genba/roles/<name>.md` is optional. Runtime reads repo files from repo root (never order worktrees), falling back to built-in roles (`planner`, `builder`, `doctor`, `mechanic`, `kaizen`, `rebaser`). A repo role may set `extends: builtin:<name>` to inherit and override frontmatter or append notes. Lines have no built-in fallback on disk, though `CellDeps.fallbackLine` supplies an in-memory fallback (used by `genba rebase` when `.genba/lines/rebase.yml` is absent).

`genba init [--force]` auto-detects stack, verify checks, runners, and `origin` URL and writes `configVersion: 1` with `herdr: 'core'`:
- `configVersion`: integer (`CONFIG_VERSION = 1`, `MIN_SUPPORTED_CONFIG_VERSION = 0`). Missing field counts as legacy `0` and migrates in memory via `migrateManifestConfig` (`0 -> 1` sets `configVersion: 1` and normalizes string `memory: "<dir>"` to `{ enabled: true, dir, autoUpdate: false }`). Future `> CONFIG_VERSION` or `< MIN_SUPPORTED_CONFIG_VERSION` fails fast.
- `minGenbaVersion`: optional `major.minor.patch` semver; `parseRepoManifest(raw, { cliVersion })` rejects when running CLI version is lower.
- `memory`: string folder path (legacy, migrated in memory) or `{ enabled, dir, autoUpdate }` (defaults: `enabled: true`, `dir: ".genba/memory"`, `autoUpdate: false`). `wiki` key is rejected.
- `mechanic`: repo-wide triage agent (`profile`, `runner`, `model`, `timeout`, `permission`). Falls back to `operators.mechanic`, then `DEFAULT_MECHANIC`.
- `operators`: repo-wide operators (`planner`, `builder`, `doctor`, `kaizen`, `rebaser`, or custom) inherited by every line. Lines omit `operators` to inherit as-is, or set `operators.<name>` with full definition or partial override (`model: null` clears inherited model).
- `herdr`: `HerdrMode` (`'core'`, default `'core'`). `herdrModeSchema` accepts literal `'core'` only and rejects `'old'` and other invalid values (`use "core"`). `migrateManifestConfig` normalizes legacy `herdr: false` and `herdr: true` to `'core'` (`changed: true`). All AI agent stations run in persistent `herdr-core` (`hc`) terminals via `createHerdrCoreRunner` (`headless: false`, `pane` always populated; no `herdr: false` runtime branch), reusing `0o600` `__exec` `PaneSpec` wrapper, `--name`, non-secret `genba*` plus `herdr.space`/`herdr.tab` and `where=<workspace> / <tab>` labels for `herdr-app` auto-adoption and `hc ls` display locally and on VPS hosts, best-effort `herdr-app do space.rename`/`tab.rename` after spawning stations and ensuring `logs` with `space.rename` deduplicated per workspace and all errors swallowed ([herdr-app rename quirk](../notes/runners/herdr-app-space-tab-rename.md)), best-effort single `logs` terminal per workspace from `splitCommand(logsCommand)` checked via `hc ls --json` and kept alive across `closeFinished()`, `hc read --lines 500`, `hc kill` + `stopGroup`, best-effort `hc rm`, plus `send` via `hc send --json [--if <status>]` without `--force` ([hc send --if quirk](../notes/runners/hc-send-if-status.md)) and `interrupt` via `hc interrupt --json`). `createHerdrCoreRunner` lazily subscribes once per runner to `hc events --json --label genba=true` (torn down on idle `closeFinished()` or `signal` abort), resolves `wait()` from events with bounded `hc get --json` fallback only while disconnected, recovers from `missed` via `hc ls --all --json --label genba=true`, and emits normalized UTC `[FACT]_HERDR_*` events via optional `onEvent` ([herdr-core event stream quirks](../notes/runners/herdr-core-event-stream.md)). `packages/cell/src/runtime/deps.ts` forwards `signal` only; outbox/`@repo/eda` ingest wiring is not connected yet. `routing.ts` takes `(headless, core)`, forwards optional `RunnerPort.send?`/`interrupt?`, and returns `false` when unsupported. Non-agent shell gates and hooks stay on plain non-PTY `createHeadlessRunner()` (no `spec.pane`). `genba doctor` always checks `hc server status --json` (fails with `herdr-core server is not running (run \`hc server start\`)`).
- `envAllowlist`: `[]` default; plain env variable names (`GENBA_*` and wildcards rejected) forwarded to agents, checks, and hooks.
- `defaults`: `{ line: "standard", cells: 1, minRemainingUsagePct: 10 }`.

CLI versioning & migration:
- `genba --version` / `-v`: prints `GENBA_VERSION` (embedded from `apps/genba/package.json` at build time, `dev` in source mode) plus 7-char `GENBA_BUILD_COMMIT` when built.
- `genba doctor`: reports `version` check and `config` check; warns when raw `.genba/config.json` has `configVersion < CONFIG_VERSION` with `genba config migrate` hint.
- `genba config migrate [--dry-run] [--json]`: runs `migrateManifestConfig` + `parseRepoManifest` and rewrites `.genba/config.json` idempotently when outdated.

## Template Lines & Line Format

| Line | Stations | Use Case |
| :--- | :--- | :--- |
| `fast` | `build -> quality-gate -> deliver` | Chores, docs, small fixes |
| `standard` | `build -> quality-gate -> audit -> deliver` | Most bugs and scoped tasks |
| `feature` | `plan -> build -> quality-gate -> audit -> deliver` | Multi-file features |
| `rebase` | `rebaser -> quality-gate -> deliver` | Rebase existing PR branch (`to: branch`, `requireAdr: false`) |

Line YAML (`packages/line/src/line.ts`):
- `changeover.root`: runs in main checkout before worktree creation, serialized across Cells; never resets uncommitted work.
- `changeover.worktree`: runs once per worktree before first station; discards changes if worktree started clean. Both rerun on recreated worktree or failure; Mechanic and escalation skip them.
- Worktrees start from `origin/<base>` when present, else local `<base>`.
- `stations`: `kind: operator` (`operator: <name>`) or `kind: inspection` (`exec: [...]`, `flakyRetries` int >= 0 default `0`, `onFail: { retry, max }`). On `inspection` failure, `flakyRetries` re-runs commands on non-zero exit when not aborted (never timeouts/aborts), discarding worktree changes before each retry, appending a retry marker to `gate.log`, calling `job.note('gate retry', command)`, and marking passed evidence with `flaky: true` and `retries`.
- `deliver`: `{ commit?, report, to: 'new-pr' | 'branch', requireAdr }`. `requireAdr: true` requires one new `<memory>/decisions/` file. `to: 'branch'` pushes the branch without opening/updating a PR and skips `orders/<slug>.md` removal.
- Unknown keys rejected; `timeout` uses `s`, `m`, `h` (default `30m`).
- Read-mode support per runner: `claude` denies edit tools (shell can write); `codex` `workspace-write` with loopback (edits caught by guard + restore); `opencode` / `antigravity` have no read mode; `cursor` / `copilot` untested.

## `ROLE.md` Contract & Live Guards

Roles (`stage: runtime`) declare `rules`, `skills`, `input`, `outputs`, `guards` (`packages/cell/src/domain/role.ts`):
- **Rules & skills**: `rules` accepts `"*"`, glob (`coding/**`), or exact `<name>` / `<name>.md` under `<config.rules>`; `skills` accepts `"*"` or exact `<name>` under `<config.skills>/*/SKILL.md`. Missing exact entries cause `env_error`; empty `rules` falls back to repo instruction files (`AGENTS.md`, `CLAUDE.md`, ...).
- **Guards**: `requireDiff` checks changes since order base (`orderPaths`), so retries after edits still report. `preserveCommits` (used by `rebaser`) rejects `done` if `isRebaseInProgress` is true or the worktree is dirty (`!isClean`), and skips `checkpoint()` commits on write stations. `allowPaths` rejects changed files outside globs (`kaizen` locks to `.genba/memory/**`); `forbidPaths` blocks matching globs. Note: `changedPaths` uses git and misses ignored files or `.git/` writes.
- **Guard checks (`guards.checks`)**: optional array of strict `{ exec, timeout? }` objects (default `[]`, default timeout `30s`, `s`/`m`/`h` > 0; rejects empty/whitespace `exec` and unknown keys). Child roles using `extends` replace base `checks` when declared (including `[]`) and inherit otherwise. `validateRoleGuards` stays pure. `guardCheckViolations` (`guard-validator.ts`) runs all checks sequentially in `workspace.path` via `runTracked` (`sh -c`, `env: {}`, `inherit: manifest.envAllowlist` so `GENBA_*` stays stripped, logged to `<stationDir>/guard.log`) and collects every failure (`exited <code>` or `timed out` + `tailOf(log)`). `station-operator.ts` runs it inside `handle()` only after structural `guardViolations` pass, returning `422 guard_failed`; skipped on `blocked` reports and post-exit checks.
- **Memory check**: any change under `memory.dir` (when `memory.enabled`) triggers `memoryProblemsOf` live on `genba operator done` ([Memory and Kaizen](./memory-and-kaizen.md)).
- **Runner quirks stay in adapters**: CLI differences live in `packages/runners/src/*.ts`, never in `ROLE.md`.
- **Doctor rule**: audit role must report every blocking finding in one round and scan the rest of the diff for similar defects so retries are not wasted.
- **`herdr-core` template compiler**: `packages/cell/src/domain/herdr-template.ts` (pure, zero IO) compiles a `RoleDefinition`, `InteractiveLaunchSpec`, and guidance paths into a deterministic `herdr-core` Markdown template (trailing `\n`) with literal single-line `---` header (no YAML quoting), optional `ready`/`submit`/`stop`/`paste_gap_ms`, and `generated_by`/`genba_project`/`genba_role`/`genba_line` markers; `sanitizeTemplateName` normalizes to `[a-z0-9-]` (64-char cap, throws if empty), `compileHerdrTemplate` keeps role prose intact while overriding `operatorCommand` and appending `## Ad-Hoc Mode` + `## Repo Guidance` (warning on leftover `{{...}}`), and `parseHerdrTemplateMeta` returns `null` without valid `---` fences (`{}` for empty header). Exported with `BUILTIN_ROLES`, `parseRole`, `guidanceOf`, and `resolveGuidance` via `@repo/cell/probes`.

## Worktrees, Checkpoints & Operator Verbs

- Stacked child orders check `hasRemoteBranch(origin, parentBranch)` and fall back to `manifest.git.baseBranch` if merged parent branch was deleted.
- Write stations own one checkpoint commit (`station-operator.ts`) unless `guards.preserveCommits` is true; retries amend only that recorded commit, never external commits.
- `CellDeps` supports `branch` (attach existing PR branch instead of `<type>/<slug>` / `genba/<slug>`), `replacesSha` (seed `.cell/replaces` when absent and pass to force-with-lease push), `skipOrderRemoval`, and `fallbackLine` (`{ name, text }`).
- Force-with-lease push overwrites remote branch only while it still points to SHA Genba last pushed.
- Prompt paths use forward slashes (`toPosixPath`); manifest folders and rule paths checked with `isEscapingPath`.

| Role | Verbs (`genba operator <verb>`) |
| :--- | :--- |
| `builder`, `planner`, `kaizen`, `rebaser` | `done [--summary]`, `block <reason>` |
| `doctor` | `verdict pass\|fail [--feedback]`, `block <reason>` |
| `mechanic` | `incident <resolution> [--step] [--diagnosis]`, `block <reason>` |
| all | `context`, `read` |

Omitted `--feedback` / `--diagnosis` reads `audit.md` / `diagnosis.md`. Exit codes: `0` accepted, `1` refused, `2` usage, `3` unreachable.

## Mechanic, Logs, and Run Archiving

- Mechanic agent: `job.line.mechanic ?? job.manifest.mechanic` (`mechanic-agent.ts`).
- Per Cell: timeline `.genba-local/cells/<cell>/events.jsonl`, process log `.genba-local/logs/<cell>.log`. Legacy `herdr: 'old'` runner and workspace creation on `CellHomes.open` were removed. Crash preserves `crash.jsonl`.
- `RunnerPort.closeFinished?.()` removes the finished terminal best-effort via `hc rm` (`herdr-core.ts`) after `archiveOrNote` when `DELIVER_STATION` passes (`routing.ts` forwards to headless and core runners); rejections log a `tab close failed` timeline note. Non-final transitions, failures, and escalations keep the terminal open.
- Agent status, blocked detection & silent-idle nudge: `RunSpec.onStatus` emits deduplicated `(status, turn, msg)` transitions (`working`, `idle`, `done`, `blocked`, `error`) from `herdr-core` (`hc events`, snapshot sync, `hc get` fallback; forwarded by `routing.ts`, ignored by `headless.ts`). `station-operator.ts` logs redacted `agent status` notes via `job.note`, rebinds the callback on warm retries via `WarmSession.setStatusHandler`, debounces `blocked` for `BLOCKED_DEBOUNCE_MS = 3_000` (cancelled if status leaves `blocked` or report is accepted), and races it in `ProcessEnd`/`raceEnd`/`runTracked`. On sustained `blocked`, warm sessions abort before reading `step.log` so `hc read --lines 500` captures the screen tail: `turn === 0` returns `env_error` (skips Mechanic) and `turn > 0` returns `blocked` (Draft PR + Andon handoff), both with redacted tail. For silent `idle`/`done` with `turn > 0` and no accepted report, `createStatusObserver` waits `IDLE_NUDGE_SETTLE_MS = 5_000` (cancelled on status change or accept) and sends at most `MAX_IDLE_NUDGES = 1` reminder via `runner.send` (`{ ifStatus: 'idle' }` for `idle`, plain `send` for `done`; [hc send --if quirk](../notes/runners/hc-send-if-status.md)), logging `agent idle nudge`. A second silent `idle`/`done` after another settle delay resolves `silent_idle` in `ProcessEnd`/`raceEnd`/`runTracked`, aborts warm sessions before reading `step.log`, and returns `failed` with redacted tail.
- Warm retries: `loop.ts` owns `WarmSessionHolder` lifecycle (`context.ts`, `MAX_WARM_RETRIES = 2`), parking live sessions across `inspection` stations and tearing down before a different order, different operator station, `mechanic`, `deliver`, `escalate`, stop signal, or loop exit. `station-operator.ts` tracks `WarmSession.lastStatus` and reuses an eligible session (same order/station/runner/model/profile/permission, non-empty feedback, under cap) without logging raw feedback text: when `lastStatus === 'idle'`, it tries `send(..., { ifStatus: 'idle' })` first to skip `interrupt`; if rejected or status is not `idle`, it falls back to `interrupt` + plain `send`; absent/`false` `send` or hitting the cap falls back to cold `abort` + `start`. `headless.ts` stays cold-only.
- `genba watch --full [--clear] [--cell <name>] [--order <slug>]` replays saved Cell entries then streams live (no daemon needed). `--clear` emits `\x1b[2J\x1b[3J\x1b[H` before the header only on a TTY; `logsCommandOf` passes it for `herdr` `logs` tabs, and `genba watch --clear` without `--full` is rejected.
- `archive()` copies `.cell/<station>/` and hook logs (excluding `*.sh*`, secrets redacted, mode `0o600`) to `.genba-local/runs/<orderId>/<stationId>/<jobId>/` best-effort per directory and per file before reporting or aborting (`loop.ts`). Missing `step.log` and `gate.log` are skipped silently; other read/write errors record an `archive failed` timeline note and continue. Unexpected errors and aborts (`CellStopped` or aborted signal) with a non-empty message also write redacted `error.txt` (`0o600`).
- On delivery or escalation, Cell writes `.genba-local/runs/<orderId>/summary.md` (order, report, commit message up to 2000 chars redacted, and `failures.log` notes).

## One-Off Run (`genba run <order.md> --once`)

- Runs one order in-process: no daemon, no TCP port, `:memory:` SQLite, temporary Cell `once-<hex>`.
- Refuses existing local order branch (`<type>/<slug>` when `type` is set, else `genba/<slug>`), `depends_on`, non-queued status, or concurrent `--once` on same slug.
- Flags (only valid with `--once`):
  - `--no-deliver`: skips push/PR/Andon issue; removes worktree on delivery, keeps on block/interrupt; writes `diff.patch` and `metrics.json` in `.genba-local/runs/<orderId>/`.
  - `--slug <name>`, `--line <name>`, `--base <ref>`: override slug, line, or starting commit/ref.

## `genba clean`

- Removes run folders of `closed` PRs (`apps/genba/src/cli/commands/clean.ts`).
- Removes worktree and local order branch (`genba/<slug>` or `<type>/<slug>` across `ORDER_BRANCH_PREFIXES` via `parseOrderBranch`) for finished PR branches (`merged`/`closed`) or branches merged into base, keeping any with an `open` PR, no own commits in reflog, or uncommitted work (ignored files count unless regenerable: `node_modules`, `.turbo`, `dist`, `.agents`, `.cell`, `.cursor`, `.husky/_`, `.mcp.json`, `AGENTS.md`, `CLAUDE.md`).
- Non-`genba/` conventional branches are ignored unless owned by a run summary or worktree (`hasGenbaOwner`), so merged human branches are never deleted.
- Text output reports actual branch name; `--json` emits `orders` as slug strings.
- Reads all PR statuses before deleting; removes worktrees/branches before run folders so PR evidence stays intact.
