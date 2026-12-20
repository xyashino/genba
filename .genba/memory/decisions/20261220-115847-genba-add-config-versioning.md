---
scope: genba/cli
summary: Add CLI semver reporting and configVersion migration checks
why: Prevent silent config drift between older or newer .genba/config.json and the genba binary
date: 2026-12-20
sources:
  - apps/genba/package.json
  - apps/genba/src/cli/main.ts
  - apps/genba/src/cli/commands/config.ts
  - apps/genba/src/cli/commands/doctor.ts
  - apps/genba/src/cli/commands/init.ts
  - packages/line/src/manifest.ts
tags: [cli, config, versioning]
---

- Bump apps/genba/package.json to 0.1.0 and embed GENBA_VERSION at build time
- Support genba --version and -v printing semver and short commit when built
- Export CONFIG_VERSION=1, MIN_SUPPORTED_CONFIG_VERSION=0, migrateManifestConfig from packages/line/src/manifest.ts
- Treat missing configVersion as 0, migrate 0->1 in memory, normalize string memory path
- Reject configVersion > CONFIG_VERSION, < MIN_SUPPORTED_CONFIG_VERSION, or minGenbaVersion > running CLI version
- Write configVersion: 1 in genba init and repo .genba/config.json
- Report version and configVersion in genba doctor; warn on legacy config with migrate hint
- Add genba config migrate [--dry-run] [--json] for idempotent in-place upgrades
