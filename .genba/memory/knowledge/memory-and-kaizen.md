---
title: Memory and Kaizen
summary: Memory layers, manifest.memory flags, prompt injection, in-MR kaizen auto-update, and genba doctor checks
paths:
  - packages/line/src/memory.ts
  - packages/line/src/manifest.ts
  - packages/cell/src/domain/memory.ts
  - packages/cell/src/domain/guidance.ts
  - packages/cell/src/builtin/roles/builtin/kaizen/**
  - packages/cell/src/runtime/station-memory.ts
  - packages/cell/src/runtime/station-deliver.ts
  - packages/cell/src/runtime/station-operator.ts
  - packages/cell/src/runtime/guard-validator.ts
  - apps/genba/src/cli/services/doctor-probes.ts
sources:
  - packages/line/src/memory.ts
  - packages/line/src/manifest.ts
  - packages/cell/src/domain/memory.ts
  - packages/cell/src/domain/guidance.ts
  - packages/cell/src/builtin/roles/builtin/kaizen/ROLE.md
  - packages/cell/src/runtime/station-memory.ts
  - packages/cell/src/runtime/station-deliver.ts
  - packages/cell/src/runtime/station-operator.ts
  - packages/cell/src/runtime/guard-validator.ts
  - apps/genba/src/cli/services/doctor-probes.ts
  - .genba/memory/decisions/20261214-200833-genba-replace-dream-with-memory-flags.md
  - .genba/memory/decisions/20261219-231635-genba-run-kaizen-before-pr-create.md
  - .genba/memory/decisions/20261220-115847-genba-add-config-versioning.md
  - .genba/memory/decisions/20261220-145233-genba-move-builtin-roles.md
verifiedAt: 9921e73
---
# Memory and Kaizen

See [Index](./index.md) and [Lines, Roles, and Cell Runtime](./lines-and-roles.md).

## Memory Layers

- **Episodic (`.genba-local/runs/<orderId>/`)**: station logs, `failures.log`, and deterministic `summary.md` written on delivery or escalation.
- **Semantic (`.genba/memory/`: `knowledge/`, `notes/`, `decisions/`)**: Git-committed Markdown with YAML frontmatter:
  - `knowledge/`: linked reference wiki, one subject per page (`index.md` entry). Required: `title`, `summary`, `sources` (repo files); optional `paths`, `verifiedAt`.
  - `notes/<topic>/`: single standalone fact or pitfall. Required: `title`, `summary`, `sources`.
  - `decisions/`: ADRs explaining lasting choices. Required: `summary`, `why`; optional `supersedes: <older filename without .md>`. Added by `kaizen`, orders with `requireAdr: true`, or repo `decision-log` rule.
- **Procedural (`.agents/skills/`, `.agents/rules/`, `.genba/roles/`)**: reusable workflows and mandatory rules.

## Config Flags (`manifest.memory`)

`.genba/config.json` accepts `"memory": ".genba/memory"` (legacy string shorthand; `migrateManifestConfig` `0 -> 1` normalizes to `{ enabled: true, dir, autoUpdate: false }` in memory or on `genba config migrate`) or `{ enabled, dir, autoUpdate }` (`packages/line/src/manifest.ts`).

- When `memory.enabled` is `false`: skips `## Memory` prompt injection, live memory guards, pre-deliver updates, and `doctor` memory checks (`memory: disabled`).
- When `memory.enabled` and `memory.autoUpdate` are `true`: `station-deliver.ts` runs `runMemoryAutoUpdate` (`station-memory.ts`) only for `deliversOf(job)` with `deliver.to === 'new-pr'`, right before `pushBranch` and `publishPr`.

## Read Path (Prompt Injection)

- Cells never dump full memory content into prompts.
- When `memory.enabled` is `true`, `station-operator.ts` indexes `<memory.dir>/knowledge/**/*.md` (`knowledgeIndexOf`), ranks pages whose `paths` overlap the order text first (`rankMemoryPages`), and emits `## Memory` in `promptFooter` (`prompt.ts`).
- Agents read relevant pages and follow links on demand.

## Write Path (In-MR `kaizen` Auto-Update)

- `runMemoryAutoUpdate` (`station-memory.ts`) runs the `kaizen` role (`job.manifest.builtin.kaizen`) in the order worktree during `runDeliverStation` only when `deliversOf(job)` is `true` and `deliver.to === 'new-pr'`, after template validation, initial outgoing secret scan, and order file removal.
- Inputs: order title/body, changed paths, `failures.log` entries, potentially stale memory pages (`matchingMemoryPages`), and full diff since `workspace.baseSha`.
- Built-in `kaizen` (`packages/cell/src/builtin/roles/builtin/kaizen/ROLE.md`) sets `requireDiff: false` and `allowPaths: ['.genba/memory/**']` — trivial changes finish without edits.
- Edits are committed on the same order branch (`docs(memory): update repo memory`). If `kaizen` blocks, fails, or hits `env_error`, `runMemoryAutoUpdate` resets the worktree to `beforeSha`, discards changes, and delivers the PR with a warning.
- `runDeliverStation` records `beforeMemorySha`, re-runs `outgoingFindings` on commits added by `kaizen` before `pushBranch`, and rolls back (`resetHard` + `discardChanges`) to `beforeMemorySha` if that scan, `pushBranch`, or `publishPr` fails (only when `kaizen` produced a commit).

## Live Guards & `genba doctor`

- `memoryProblemsOf` (`packages/cell/src/domain/memory.ts`) runs live in `guard-validator.ts` on any change under `memory.dir` (when `memory.enabled`) and in `genba doctor` (`memoryCheck` in `doctor-probes.ts`):
  - Broken relative links inside `memory.dir` fail.
  - Missing `title`/`summary`/`sources` on `knowledge/` or `notes/`, or missing `summary`/`why` on `decisions/`, fail.
  - Non-repo `sources` (URLs, PR numbers, `.genba-local/`, missing files) on `knowledge/` or `notes/` fail (historical `decisions/` are exempt).
  - `knowledge/` or `notes/` pages citing a `decisions/` record replaced via `supersedes` fail.
  - `doctor` warns when `git diff --stat <verifiedAt>..HEAD -- <paths>` is non-empty.
- Pitfalls:
  - `doctor` silently skips staleness if `git diff <verifiedAt>..HEAD` fails — set `verifiedAt` to a commit reachable on base (`git merge-base --is-ancestor <sha> origin/main`).
  - `parseMemoryPage` uses YAML `failsafe` schema (`packages/line/src/memory.ts`) so all-digit short SHAs keep leading zeros.
