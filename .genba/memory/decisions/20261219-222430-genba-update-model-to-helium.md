---
scope: genba
summary: Migrate configured Hydrogen models to Helium
why: Switch antigravity roles in .genba config and standard line to gemini-helium-medium
date: 2026-12-19
tags: [config, models, antigravity]
---

- Updated `.genba/config.json` roles `mechanic`, `builder`, `doctor`, `kaizen` from `gemini-4-hydrogen-medium` to `gemini-helium-medium`.
- Updated `.genba/lines/standard.yml` `doctor` override from `gemini-4-hydrogen-medium` to `gemini-helium-medium`.
- Left `planner` on `gemini-4-neon-medium` and unit test fixture strings in `packages/runners/src/__tests__/runners.test.ts` unchanged.
- Verified exact model id `gemini-helium-medium` via `agy models`.
