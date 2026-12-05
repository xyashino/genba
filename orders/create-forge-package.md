---
title: Create @repo/forge package unifying git, gh, and glab
line: feature
priority: medium
plan: forge-package
---

## Objective

Create a standalone workspace package `packages/forge` (`@repo/forge`) that wraps local `git` and remote `gh`/`glab` CLIs behind a single flat unified API (`createForge()`), with zero dependency on `packages/cell`, `packages/factory`, `@repo/contracts`, or `@repo/line`.

## Context

- Existing `git` and `gh`/`glab` implementations live in `packages/cell/src/adapters/git/` (`git.ts`, `exclude.ts`) and `packages/cell/src/adapters/forge/` (`cli.ts`, `detect.ts`, `gh.ts`, `glab.ts`, `router.ts`, `secret-guard.ts`), backed by `packages/cell/src/ports/git.port.ts` and `packages/cell/src/ports/forge.port.ts`.
- Layer 0 workspace packages like `packages/host` use `package.json` with `"exports": { "./*": "./src/*.ts" }`, `"type": "module"`, `"private": true`, and scripts `check-types`, `lint`, `test`.
- `packages/forge` only needs `@repo/host` (`ProcessPort`, `FsPort`) for process and filesystem IO.

## Requirements

- Scaffold `packages/forge` (`@repo/forge`) matching `packages/host` conventions (`package.json`, `tsconfig.json`, `eslint.config.mjs`). Depend only on `@repo/host` (plus workspace devDependencies and `catalog:` versions).
- Export a flat unified client factory `createForge({ process, fs, config? })` from `packages/forge/src/client.ts` (`@repo/forge/client`) that combines:
  - **Git operations**: `currentBranch`, `isClean`, `status`, `headSha`, `hasCommit`, `remoteUrl`, `hasRemoteBranch`, `hasAuthorIdentity`, `worktreeAdd`, `worktreeAttach`, `worktreeRemove`, `deleteBranch`, `excludeLocally`, `commit`, `commitAll`, `removeTracked`, `push`, `resetHard`, `discardChanges`, `baseRef`, `mergeBase`, `changedPaths`, `addedPaths`, `diffSince`, `commitCountSince`, `commitsSince`, `branchHead`.
  - **Unified remote forge operations** (auto-routed to `gh` or `glab` via `origin` remote URL or explicit `config.provider`/`config.host`): `publishPr`, `upsertIssue`, `getPrStatus`, `getPrChecks`, `checkAuth`.
- Define generic, Genba-agnostic types in `packages/forge/src/types.ts`: `ForgeProvider` (`'github' | 'gitlab'`), `PrOutcome`, `PrCheck`, `AddedLine`, `CommitRecord`, `PublishPrSpec`, `UpsertIssueSpec`, `ForgeRef`, `ForgeResult`, `ForgeError`, `GitClient`, `RemoteForgeClient`, `ForgeClient`.
- Keep clean modular subpath exports (`@repo/forge/client`, `@repo/forge/git`, `@repo/forge/gh`, `@repo/forge/glab`, `@repo/forge/detect`, `@repo/forge/types`) with no barrel `index.ts`.
- Support marker-based body preservation in `publishPr` and `upsertIssue` using plain strings/sections (no dependency on `packages/cell` domain types).
- Add black-box unit tests under `packages/forge/src/__tests__/` covering `git`, `detect`, `gh`, `glab`, provider auto-routing, and the unified `createForge()` client using stubbed `ProcessPort` / temp git repos (no real `gh`/`glab` network calls or real PATH probing for `gh`/`glab`).

## Verify first

- Check `packages/host/tsconfig.json`, `packages/host/eslint.config.mjs`, and root `turbo.json` to match workspace configuration and verify `packages/*` is auto-included in `bun run ci:verify`.
- Check `packages/cell/src/adapters/git/git.ts` and `packages/cell/src/adapters/forge/{gh,glab,cli,detect,router}.ts` to preserve all edge-case handling (e.g. `push` force-with-lease `replacing`, `excludeLocally`, `gh`/`glab` host env/flags, non-fatal warnings).

## Open decisions

- **Secret scanning**: default is to keep Genba's secret scanner (`secret-guard.ts` / `@repo/line/secrets`) in `packages/cell` and optionally accept a `beforePublish` hook or guard callback in `@repo/forge`, so `@repo/forge` stays free of `@repo/line` coupling.
- **PR/issue body formatting**: default is to accept plain markdown strings (with optional marker comment tag for preserving human-written text outside managed blocks) rather than Genba-specific `Body`/`Section` types.

## Out of scope

- Modifying or deleting files inside `packages/cell` or `apps/genba` (handled by `rewire-cell-to-forge-package`).
- Publishing `@repo/forge` to npm.

## Done when

- [ ] `packages/forge` exists with `package.json`, `tsconfig.json`, `eslint.config.mjs`, and subpath exports for `client`, `git`, `gh`, `glab`, `detect`, and `types`.
- [ ] `packages/forge/package.json` has no dependency on `@repo/cell`, `@repo/factory`, `@repo/contracts`, or `@repo/line`.
- [ ] `createForge()` exposes the flat unified `git` + `gh`/`glab` API and passes unit tests for both GitHub and GitLab adapters.
- [ ] `packages/cell` and `apps/genba` are untouched.
- [ ] `bun run ci:verify` passes.
- [ ] `bun run nitpick:check` passes.
