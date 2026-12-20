---
title: Add CLI version reporting and configVersion compatibility checks for .genba/config.json
line: feature
type: feat
priority: high
---

## Objective

Embed the Genba CLI semver into the binary (`genba --version`) and add integer `configVersion` (with optional `minGenbaVersion`) plus a migration hook to `.genba/config.json` so outdated or newer configs fail clearly or warn instead of silently drifting.

## Context

- `apps/genba/package.json` currently has `"version": "0.0.0"` and its `build` script only embeds `GENBA_BUILD_COMMIT` and `GENBA_SOURCE_DIR` via `--define`.
- `apps/genba/src/cli/main.ts` reads `GENBA_BUILD_COMMIT` (lines 350-351) and has no `--version` / `-v` flag in `USAGE`.
- `packages/line/src/manifest.ts` defines `repoManifestSchema` (`z.object`, not `z.strictObject`) and `parseRepoManifest(raw)` with no `configVersion` or `minGenbaVersion` fields.
- `.genba/config.json` in this repo currently has no version field.

## Verify first

- Check `apps/genba/src/cli/commands/init.ts` to see how `genba init` writes `.genba/config.json`.
- Check `apps/genba/src/cli/services/doctor-probes.ts` to see how `doctor` reports config checks and warnings.
- Check `apps/genba/src/cli/main.ts` for how global flags like `--help` are parsed before command dispatch.
- Check whether `packages/line/src/manifest.ts` has callers expecting `parseRepoManifest` to stay synchronous (keep it synchronous).

## Requirements

- **CLI version**:
  - Read `version` from `apps/genba/package.json` and embed it at build time (e.g. `GENBA_VERSION`) alongside `GENBA_BUILD_COMMIT`.
  - Support `genba --version` and `genba -v` printing the version (and short build commit when available), exiting `0`.
  - Set `apps/genba/package.json` version to `0.1.0` (or keep `0.0.0`? Default: `0.1.0`).
- **Config versioning in `packages/line/src/manifest.ts`**:
  - Export `CONFIG_VERSION = 1` and `MIN_SUPPORTED_CONFIG_VERSION = 0` (missing `configVersion` is treated as legacy version `0`).
  - Add optional `configVersion` (non-negative integer) and optional `minGenbaVersion` (valid semver string) to `repoManifestSchema`.
  - Add a pure `migrateManifestConfig(raw)` helper implementing ordered version steps (`0 -> 1`, ready for future `1 -> 2` migrations). Migrating `0 -> 1` sets `configVersion: 1` and normalizes legacy string `memory: "<dir>"` to `{ enabled: true, dir, autoUpdate: false }`.
  - Fail fast with a clear error when:
    - `configVersion > CONFIG_VERSION` ("configVersion N requires a newer genba CLI; run `genba update`").
    - `configVersion < MIN_SUPPORTED_CONFIG_VERSION` (unsupported legacy config).
    - `minGenbaVersion` is set and greater than the running CLI version (when CLI version is provided to validation).
  - Older supported configs (`< CONFIG_VERSION`) continue to load via in-memory migration.
- **CLI integration**:
  - `genba init` writes `configVersion: CONFIG_VERSION` into new `.genba/config.json` files.
  - `genba doctor` reports the CLI version and config version; warns when `.genba/config.json` is older than `CONFIG_VERSION` and suggests running `genba config migrate`.
  - Add `genba config migrate [--dry-run] [--json]` to apply `migrateManifestConfig` and rewrite `.genba/config.json` cleanly when outdated (no-op when already at `CONFIG_VERSION`).
- Update this repo's `.genba/config.json` to include `"configVersion": 1`.

## Open decisions

- `minGenbaVersion` comparison: compare standard `major.minor.patch` semver; default to rejecting only when `current < minGenbaVersion`.
- Keep `line` YAML versioning out of this order so config schema and CLI versioning land first in one focused change.

## Out of scope

- Automatic migration of `.genba/lines/*.yml` or `.genba/roles/*.md`.
- Switching `repoManifestSchema` to `z.strictObject` in the same change (avoid breaking existing repos with extra keys).
- Automated release/publish pipelines.

## Done when

- `genba --version` / `genba -v` prints the CLI version and exits `0`.
- `parseRepoManifest` treats missing `configVersion` as `0`, migrates `0 -> 1` in memory, and rejects `configVersion > CONFIG_VERSION` with an actionable error.
- `minGenbaVersion` higher than the running CLI version is rejected with an actionable error.
- `genba init` writes `configVersion: 1`.
- `genba doctor` reports CLI + config versions and warns on older configs.
- `genba config migrate` (including `--dry-run`) upgrades legacy `.genba/config.json` cleanly and is idempotent.
- `bun run check-types`, `bun run lint`, `bun run format:check`, and `bun run test` pass for touched packages.
