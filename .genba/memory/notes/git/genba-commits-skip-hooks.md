---
title: Genba commits skip git hooks
summary: Hooks never check agent commits; line gates and CI do
paths:
  - packages/forge/src/git.ts
sources:
  - packages/forge/src/git.ts
verifiedAt: db7bb36
---
# Genba commits skip git hooks

Genba commits and pushes with `--no-verify`. A rule enforced only by a husky hook does not apply to them: run it in a line gate or in CI.
