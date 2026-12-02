---
scope: genba
summary: Stop caching the genba build so its commit stamp follows HEAD
why: Turbo replayed a binary stamped with an older commit, so genba doctor reported sources differ from HEAD
---

- `turbo.json` sets `cache: false` on `@repo/genba#build`, keeping its `dependsOn` `^build` and `outputs` `dist/**`
- The commit is not in the turbo cache key, so a commit with an unchanged tree replayed the old `GENBA_BUILD_COMMIT`
- Every `bun run build` force-executes the genba build; other packages and tasks stay cached
