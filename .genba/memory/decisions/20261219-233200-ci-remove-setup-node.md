---
scope: ci
summary: Use only Bun in CI and package scripts
why: Genba runs on Bun so CI and package builds do not need Node 24 setup
date: 2026-12-19
tags: [ci, bun]
---

- Removed the `Setup Node` (`actions/setup-node`) step from `.github/workflows/pr-ci.yml`.
- Removed `engines.node` from root `package.json`.
- Switched `@repo/nitpick` `build` script from `node -e` to `bun -e`.
