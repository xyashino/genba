---
title: Group mechanic, kaizen, and rebaser under builtin in config
line: standard
type: feat
priority: medium
depends_on: split-builtin-roles-folders
---

## Objective

Add a `builtin` object to `.genba/config.json` containing the required built-in roles `mechanic`, `kaizen`, and `rebaser`, so roles invoked by Genba itself live in one place instead of being split across top-level `mechanic`, `operators.kaizen`, and a fallback in `genba rebase`.

## Context

Currently the three built-in roles are configured and resolved in different ways:

- `packages/line/src/manifest.ts`: `mechanic` is top-level on `repoManifestSchema` (falls back to `operators.mechanic`, then `DEFAULT_MECHANIC`), while `kaizen` is read from `operators.kaizen` (falling back to `DEFAULT_OPERATORS.kaizen`) via `memoryOperatorOf`.
- `apps/genba/src/standalone/rebase.ts`: `resolveRebaseLine` checks `manifest.operators.rebaser`; when missing it copies `DEFAULT_OPERATORS.rebaser`, swaps `runner` to `operators.builder.runner`, and deletes `model`.
- `packages/cell/src/runtime/mechanic-agent.ts`: reads `job.line.mechanic ?? job.manifest.mechanic`.
- `packages/cell/src/runtime/station-memory.ts`: reads `memoryOperatorOf(job.manifest)`.
- `apps/genba/src/cli/services/doctor-probes.ts`: probes `manifest.mechanic`.
- `apps/genba/src/cli/commands/init.ts`: writes top-level `mechanic` and puts `kaizen`/`rebaser` under `operators`.
- `.genba/config.json`: has top-level `mechanic`, `operators.kaizen`, and no `rebaser`.

## Requirements

- Add `builtin` to `repoManifestSchema` in `packages/line/src/manifest.ts` with keys `mechanic`, `kaizen`, and `rebaser` (each validated by `agentSchema`).
- Require `builtin.mechanic`, `builtin.kaizen`, and `builtin.rebaser` in the parsed `RepoManifest` shape.
- Update consumers to read from `manifest.builtin`:
  - `packages/cell/src/runtime/mechanic-agent.ts`: `job.line.mechanic ?? job.manifest.builtin.mechanic`.
  - `packages/cell/src/runtime/station-memory.ts`: `job.manifest.builtin.kaizen` (remove or update `memoryOperatorOf`).
  - `apps/genba/src/cli/services/doctor-probes.ts`: `manifest.builtin.mechanic` (and check whether `kaizen`/`rebaser` should be probed alongside it).
  - `apps/genba/src/standalone/rebase.ts`: use `manifest.builtin.rebaser` directly instead of synthesizing from `DEFAULT_OPERATORS.rebaser` and `operators.builder.runner`.
- Update `apps/genba/src/cli/commands/init.ts` to emit `builtin: { mechanic, kaizen, rebaser }` and keep line-level roles (`planner`, `builder`, `doctor`) under `operators`.
- Update `.genba/config.json` to move `mechanic` and `kaizen` into `builtin` and add `builtin.rebaser`.
- Update existing tests in `packages/line`, `packages/cell`, and `apps/genba` to use `builtin` and add tests verifying `builtin.mechanic`, `builtin.kaizen`, and `builtin.rebaser` parsing and resolution (including missing-key errors).

## Open decisions

- Legacy config fallback: default is to require `builtin.{mechanic, kaizen, rebaser}` strictly in `repoManifestSchema` (fail fast with a clear Zod error naming `builtin`). Confirm before merging if existing repos need a migration shim reading legacy `mechanic` / `operators.kaizen` / `operators.rebaser`.
- Config versioning: if a config version migration PR lands before this order, bump the config version and register a migration step; otherwise keep this scoped to schema + init + `.genba/config.json`.
- `rebaser` model in `.genba/config.json`: default is `gemini-helium-medium` (matching the other configured Antigravity operators in `.genba/config.json`).

## Out of scope

- Changing how lines override `operators` or `line.mechanic` in `.genba/lines/*.yml`.
- Changing built-in role prompt markdown files or `DEFAULT_OPERATORS` runner/model defaults for non-builtin roles (`planner`, `builder`, `doctor`).
- Adding new runner capabilities or changing `genba rebase` git/PR logic.

## Done when

- `packages/line/src/manifest.ts` parses and requires `builtin.mechanic`, `builtin.kaizen`, and `builtin.rebaser`.
- `mechanic-agent.ts`, `station-memory.ts`, `doctor-probes.ts`, `rebase.ts`, and `init.ts` all use `manifest.builtin`.
- `.genba/config.json` defines `builtin.{mechanic, kaizen, rebaser}` with no top-level `mechanic` or `operators.kaizen`.
- `bun run test`, `bun run lint`, `bun run check-types`, and `bun run format:check` pass for every touched package.
