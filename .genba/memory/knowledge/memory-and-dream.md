---
title: Memory and Dream Consolidation
summary: Three-layer memory, prompt indexing, dream gate, and doctor staleness checks
paths:
  - .genba/memory/**
  - packages/line/src/memory.ts
  - packages/cell/src/domain/memory.ts
  - packages/cell/src/builtin/roles/kaizen/**
  - apps/genba/src/cli/commands/dream.ts
  - apps/genba/src/cli/commands/doctor.ts
  - apps/genba/src/builtin/lines/dream.yml
sources:
  - decisions/20261129-215700-genba-add-brain-wiki.md
  - decisions/20261129-233049-genba-add-doctor-wiki-dream.md
verifiedAt: 9c72e98
---
# Memory and Dream Consolidation

See [Index](./index.md) and [Cell Runtime and Guards](./cell-runtime-and-guards.md).

## Three Memory Layers

- **Episodic (`.genba-local/runs/<orderId>/`)**: raw station logs plus deterministic `summary.md` written on delivery or escalation.
- **Semantic (`.genba/memory/`: `knowledge/`, `notes/`, `sessions/`)**: Git-committed Markdown pages with YAML frontmatter (`title`, `summary`, `paths`, `sources`, `verifiedAt`), lateral context links (`[Topic](./topic.md)`), and evidence links (`decisions/...`, source paths).
- **Procedural (`.agents/skills/`, `.agents/rules/`, `.genba/roles/`)**: reusable workflows and mandatory rules.

## Read Path (Prompt Injection)

- Cells never dump full memory content into prompts.
- `station-operator.ts` indexes `.genba/memory/knowledge/**/*.md`, ranks pages whose `paths` match the current order first (`rankMemoryPages`), and injects a compact `## Memory` list into `promptFooter`.
- Agents read relevant pages on demand and follow context and evidence links.

## Write Path (`genba dream`)

- Never edit shared `.genba/memory/` pages inside parallel feature PRs; consolidate via the serialized `dream` line (`kaizen` role -> `deliver` PR).
- `genba dream [--now] [--dry-run] [--json]` takes delivered runs whose PR merged plus escalated runs, once `manifest.dream.everyMerged` (default `5`) are ready, or with `--now`.
- A delivered run with a `closed` PR is deleted (not with `--dry-run`); `open` waits.
- A `merged` run may not be on `main` ([stacked PR pitfall](./order-lifecycle.md)). Verify its code is in `HEAD` before recording facts from it.
- A run is marked (`dream.json`) only when its `sessions/<orderId>.md` is on the dream branch. Folders are deleted only after that memory PR merges and `dream.keepRunsDays` (default `30`) pass; a closed memory PR makes the runs ready again.
- `dream` line runs are never consolidated, so a memory PR does not count toward the next dream.
- `summary.md` notes carry each failure and review feedback from `failures.log` (`packages/cell/src/runtime/loop.ts`).
- `.genba/memory/decisions.md` records each decision; replaced ones (`supersedes` or a `superseded` record) may not be cited by knowledge or notes (`packages/cell/src/domain/memory.ts`).
- The brief takes `HEAD`, every decision without a record, and stale-page diffs from the invoking checkout. If that checkout lags the dream worktree, verify against the worktree's `HEAD`.
- Built-in `kaizen` role enforces `allowPaths: ['.genba/memory/**']` and live broken-link validation.

## Health Checks (`genba doctor`)

- `memory`: broken links, missing frontmatter and non-file sources fail; pages whose `paths` changed since `verifiedAt` warn. `dream runs`: warns once the local run summary count reaches `dream.everyMerged`, without forge calls.
- Pitfall: `doctor` and the dream brief skip a page silently when `git diff <verifiedAt>..HEAD` fails. Set `verifiedAt` to a commit that stays reachable on the base branch; check it with `git merge-base --is-ancestor <sha> origin/main`.
- `parseMemoryPage` reads frontmatter with the YAML failsafe schema, so all-digit short SHAs keep leading zeros (`packages/line/src/memory.ts`).
