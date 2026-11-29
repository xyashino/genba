---
title: Wiki and Dream Consolidation
summary: Three-layer agentic memory layout, compact prompt indexing, merged-only dream gate, and cleanup
paths:
  - .genba/wiki/**
  - packages/line/src/wiki.ts
  - packages/cell/src/builtin/roles/kaizen/**
  - apps/genba/src/cli/commands/dream.ts
  - apps/genba/src/builtin/lines/dream.yml
sources:
  - decisions/20261129-215700-genba-add-brain-wiki.md
verifiedAt: 1906b4d
---
# Wiki and Dream Consolidation

See [Index](./index.md) and [Cell Runtime and Guards](./cell-runtime-and-guards.md).

## Three Memory Layers

- **Episodic (`.genba-local/runs/<orderId>/`)**: raw station logs plus deterministic `summary.md` written on delivery or escalation.
- **Semantic (`.genba/wiki/`)**: Git-committed Markdown pages with YAML frontmatter (`title`, `summary`, `paths`, `sources`, `verifiedAt`), lateral context links (`[Topic](./topic.md)`), and evidence links (`decisions/...`, source paths).
- **Procedural (`.agents/skills/`, `.agents/rules/`, `.genba/roles/`)**: reusable workflows and mandatory rules.

## Read Path (Prompt Injection)

- Cells never dump full wiki content into prompts.
- `station-operator.ts` indexes `.genba/wiki/**/*.md`, ranks pages whose `paths` match the current order first (`rankWikiPages`), and injects a compact `## Wiki` list into `promptFooter`.
- Agents read relevant pages on demand and follow context and evidence links.

## Write Path (`genba dream`)

- Never edit shared `.genba/wiki/` pages inside parallel feature PRs; consolidate via the serialized `dream` line (`kaizen` role -> `deliver` PR).
- `genba dream [--now] [--dry-run] [--json]` checks Forge MR status for every local run with a `prNumber`:
  - `closed` (unmerged): deletes `.genba-local/runs/<orderId>/` immediately.
  - `open`: keeps locally and waits.
  - `merged`: eligible for consolidation once `manifest.dream.everyMerged` (default `5`) is reached, or immediately with `--now`.
- Once the wiki PR opens cleanly, consolidated `.genba-local/runs/<orderId>/` folders are deleted.
- Built-in `kaizen` role enforces `allowPaths: ['.genba/wiki/**']` and live broken-link validation.
