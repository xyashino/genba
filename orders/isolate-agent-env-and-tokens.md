---
title: Isolate agent environment variables and daemon credentials
line: feature
priority: high
plan: hardening
---

## Objective

Prevent spawned agent processes from inheriting unrelated parent environment variables (forge/cloud tokens) and stop agents running inside a repo worktree from reading the daemon's `.genba-local/cli-token`.

## Context

- `packages/cell/src/adapters/process/child-env.ts` currently strips only `GENBA_*` variables, passing the rest of `process.env` to headless agents (`packages/cell/src/adapters/runners/headless.ts`).
- `packages/cell/src/adapters/runners/herdr.ts` unsets `GENBA_*` in its bash launcher, but still inherits the `herdr` server's full environment.
- Daemon state including `cli-token` lives under `.genba-local/` inside the repo root, so an agent in `.worktrees/<slug>/` can read `../../.genba-local/cli-token` and call CLI-only daemon endpoints (`issues/agents-can-reach-daemon-token.md`, `issues/agents-inherit-full-environment.md`).

## Verify first

- Check every caller of `childEnvOf` and every place `.genba-local` / `cli-token` path is constructed in `packages/line/src/runtime-paths.ts`, `packages/factory/`, and `apps/genba/`.
- Verify which environment variables each supported runner CLI requires for auth and normal execution (`PATH`, `HOME`, `USER`, `TERM`, `LANG`, `TMPDIR`, `XDG_*`, plus per-runner auth vars such as `ANTHROPIC_*`, `OPENAI_*`, `COPILOT_*`, `GH_TOKEN` excluded from agents, etc.).

## Requirements

- Replace blocklist-only env passing in `packages/cell/src/adapters/process/child-env.ts` with a strict base allowlist plus per-runner auth allowlist (and optional user-configured extra pass-through names in `.genba/config.json` via `packages/line/src/manifest.ts`), so forge/cloud tokens (e.g. `GITHUB_TOKEN`, `GH_TOKEN`, `GITLAB_TOKEN`, `AWS_*`) are never leaked to agents.
- Apply the same env sanitization to `packages/cell/src/adapters/runners/herdr.ts` launchers.
- Move daemon auth tokens (`cli-token`, cell tokens) out of the repo worktree tree into a user-private runtime directory (e.g. `$XDG_RUNTIME_DIR/genba/<repo-hash>/` or `~/.local/state/genba/<repo-hash>/` with `0o700` dir and `0o600` files) and ensure no agent env or prompt exposes that path.
- Document remaining OS-user boundary limits (same-user processes without container/OS-user isolation) clearly in `docs/boundaries.md`.
- Remove `issues/agents-inherit-full-environment.md` and `issues/agents-can-reach-daemon-token.md` (and their rows in `issues/README.md`) once resolved, or update `agents-can-reach-daemon-token.md` if full OS-user/container sandboxing remains a future phase.

## Open decisions

- Default for agent-visible custom env vars: allow an optional `envAllowlist?: string[]` in `.genba/config.json` so repos with custom test/build vars can opt them in without re-exposing all parent env.
- Default for OS-user / container isolation: out of scope for this order; move tokens out of the repo tree and strip env vars first.

## Out of scope

- Running Cells inside Docker containers or separate Linux user accounts.

## Done when

- Unit tests prove `childEnvOf` drops `GH_TOKEN`, `GITHUB_TOKEN`, `GITLAB_TOKEN`, `AWS_SECRET_ACCESS_KEY`, and `GENBA_*`, while keeping base POSIX vars and the active runner's auth vars plus `spec.env`.
- Daemon `cli-token` is no longer written under `<repo>/.genba-local/`; `genba start`, `genba queue`, `genba stop`, and `apps/genba/src/__tests__/e2e.test.ts` pass using the new runtime path.
- `bun run test`, `bun run lint`, `bun run check-types`, `bun run format:check`, and `bun run nitpick:check` pass.
- One ADR entry is added in `.genba/memory/decisions/`.
