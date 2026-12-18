---
title: Add PR metadata lookup and git rebase primitives to forge and cell ports
line: standard
priority: high
plan: pr-rebase
---

## Objective

Extend `@repo/forge` and `@repo/cell` ports with PR branch/conflict lookup (`getPrInfo`) and git fetch/rebase primitives (`fetch`, `rebase`, `rebaseAbort`, `isRebaseInProgress`, `aheadBehind`) so Genba can inspect open PRs and rebase their branches safely.

## Context

- `packages/forge/src/types.ts` defines `GitClient` and `RemoteForgeClient`; `packages/forge/src/git.ts` implements `GitClient`, and `packages/forge/src/gh.ts` and `packages/forge/src/glab.ts` implement `RemoteForgeClient`.
- `packages/cell/src/ports/git.port.ts` and `packages/cell/src/ports/forge.port.ts` mirror these operations for `packages/cell` and `apps/genba`; `packages/cell/src/adapters/forge/forge.ts` wraps `@repo/forge` with secret guarding.
- Currently `getPrStatus` only returns `'open' | 'merged' | 'closed'` and `GitClient` has no `fetch`, `rebase`, or `aheadBehind` methods.

## Verify first

- Check `packages/cell/src/adapters/forge/secret-guard.ts` to confirm new read-only `ForgePort` methods pass through cleanly.
- Check `packages/forge/src/glab.ts` JSON schema for `glab mr view <iid> --output json` fields (`source_branch`, `target_branch`, `sha`, `has_conflicts`, `detailed_merge_status`, `state`).
- Check `gh pr view <number> --json` fields (`state`, `headRefName`, `baseRefName`, `headRefOid`, `mergeable`, `url`).

## Open decisions

- GitHub `mergeable` can transiently return `UNKNOWN` while GitHub recomputes mergeability | map `UNKNOWN` to `mergeable: 'unknown'` in `PrInfo` (alongside `'mergeable'` and `'conflicting'`) so callers can still fetch and verify locally via git.

## Out of scope

- CLI commands, `rebaser` role, `rebase` line, or Cell runtime changes (covered by downstream orders in `pr-rebase`).

## Done when

- [ ] `RemoteForgeClient` (`packages/forge/src/types.ts`) and `ForgePort` (`packages/cell/src/ports/forge.port.ts`) expose `getPrInfo(cwd, prNumber)` returning `{ number, url, state, headBranch, baseBranch, headSha, mergeable }` (`state`: `'open' | 'merged' | 'closed'`, `mergeable`: `'mergeable' | 'conflicting' | 'unknown'`)
- [ ] `createGhClient` (`packages/forge/src/gh.ts`), `createGlabClient` (`packages/forge/src/glab.ts`), and `createForgeRouter` (`packages/cell/src/adapters/forge/forge.ts`) implement `getPrInfo`
- [ ] `GitClient` (`packages/forge/src/types.ts`), `createGitClient` (`packages/forge/src/git.ts`), and `GitPort` (`packages/cell/src/ports/git.port.ts`) expose:
  - `fetch(cwd, ref)`: runs `git fetch origin <ref>` (throws on failure)
  - `rebase(cwd, onto)`: runs `git rebase <onto>`, returning `'clean'` on exit 0 or `'conflict'` when rebase stops on conflicts (throws on other git errors)
  - `rebaseAbort(cwd)`: runs `git rebase --abort`
  - `isRebaseInProgress(cwd)`: returns `true` when `rebase-merge` or `rebase-apply` exists in the worktree git dir
  - `aheadBehind(cwd, base, head)`: returns `{ ahead, behind }` commit counts via `git rev-list --left-right --count <base>...<head>`
- [ ] Tests cover `getPrInfo` (gh + glab, including `mergeable`, `conflicting`, `unknown`) and all new `GitClient` methods (including clean rebase, conflicting rebase + `isRebaseInProgress` + `rebaseAbort`, and `aheadBehind`) through the public interface
- [ ] `bun run test` passes
- [ ] `bun run lint` passes
- [ ] `bun run check-types` passes
- [ ] `bun run format:check` passes
