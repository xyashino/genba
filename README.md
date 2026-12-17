# Genba

Injectable autonomous software factory for any git repo. Wraps existing AI CLIs (`claude`, `codex`, `copilot`, `cursor`, `opencode`, `antigravity`) into repeatable production lines delivering verified Pull/Merge Requests — zero server required on day 1.

## Quick start

Needs `git` with an `origin` remote, a logged-in `gh` or `glab`, and `claude` (other runners are unverified, see [issues/](issues/README.md)).

```sh
bun install && bun run build   # compiles apps/genba/dist/genba
node scripts/install.mjs       # copies it to ~/.local/bin

cd your-repo
genba init                     # writes .genba/ config, lines and roles
genba doctor
genba test pr                  # opens and updates a real PR and issue; close both after
genba run order.md             # one order, to a pull request
genba run order.md --once      # same, without daemon or queue
```

Order file: markdown, optional frontmatter (`title`, `line`, `priority`, `depends_on`). File name is the slug.

Queue mode: `genba orders import` (queues `orders/*.md`, or `genba orders import <path>...`), `genba start 3`, `genba watch` (`--full` for detailed Cell history), `genba queue`, `genba sync` (records merged or closed PRs), `genba checks` (CI of delivered PRs), `genba incident`, `genba clean`, `genba stop`. When `memory.autoUpdate` is enabled in `.genba/config.json`, `kaizen` updates `.genba/memory/` inside each delivered MR. `genba --help` lists all commands.

In this repo, `genba doctor` warns when the binary lags behind the checked out sources.

`genba update [--repo <path>] [--force] [--no-restart]`: pull, install, build, replace running binary. Checkout: `--repo`, else `GENBA_REPO`, else build checkout. Clean checkout on `main` required; `--force` allows other branches and rebuild when up to date. Idle daemon restarts with same cell count; busy one keeps running with warning unless `--force`.

> Agents run with your user rights and without permission prompts. Use genba only on repos and orders you trust.

## Windows

Native Windows (`x64`) runs headless mode (`herdr` pane mode is POSIX-only).

- Install from source: `bun install && bun run build`, then `node scripts/install.mjs` installs `genba.exe` to `%LOCALAPPDATA%\genba\bin\genba.exe` (`GENBA_INSTALL_DIR` overrides).
- Install release binary: `powershell -ExecutionPolicy Bypass -File scripts/install-release.ps1` (verifies `SHA256SUMS`).
- Requires Git for Windows (Git Bash on `PATH`) for POSIX `lines/*.yml` `changeover` and `exec` hooks.

## Docs

- [docs/README.md](docs/README.md) — Overview, core value, glossary
- [.genba/memory/knowledge/index.md](.genba/memory/knowledge/index.md) — Engineering reference map
- [.genba/memory/knowledge/architecture.md](.genba/memory/knowledge/architecture.md) — Monorepo layout, runtime boundaries, import rules
- [.genba/memory/knowledge/boundaries.md](.genba/memory/knowledge/boundaries.md) — Runtime ownership matrix, topology, invariants
- [.genba/memory/knowledge/lines-and-roles.md](.genba/memory/knowledge/lines-and-roles.md) — Repo-agnostic Lines, `ROLE.md` guards, Cell runtime
- [.genba/memory/knowledge/forge-delivery-and-safety.md](.genba/memory/knowledge/forge-delivery-and-safety.md) — PR/MR templates, Forge Andon, secret scanning
- [.genba/memory/knowledge/memory-and-kaizen.md](.genba/memory/knowledge/memory-and-kaizen.md) — Memory layers, `manifest.memory` flags, in-MR `kaizen`
- [.genba/memory/knowledge/migration.md](.genba/memory/knowledge/migration.md) — Phased migration plan from `software-factory`

## Workspace

- `apps/`: applications
- `packages/factory`: local server (Hono, scheduler, supervisor, SQLite)
- `packages/line`: definitions shared by app and factory
- `packages/host`: process, fs, and workspace I/O shared by app and factory
- `packages/contract-kit`: shared Zod contract field/reply helpers
- `packages/sqlite-kit`: Bun SQLite + Drizzle DB & migration helpers
- `packages/prompt`: typed frontmatter + Handlebars template renderer (`stage: sync` and `stage: runtime`)
- `packages/nitpick`: AI rules/skills/docs generator & checker
- `packages/eslint-config`: shared ESLint configs
- `packages/typescript-config`: shared TypeScript configs

## Commands

- `bun install`: install dependencies, set up husky, build & sync nitpick
- `bun run ci:verify`: format check, lint, type-check, test, and build via Turborepo
- `bun run nitpick:sync`: regenerate AI docs from `.nitpick/`
- `bun run nitpick:check`: verify generated docs and commit/decision rules
