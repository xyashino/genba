---
title: Genba commits skip git hooks
summary: Hooks never check agent commits; line gates and CI do
paths:
  - packages/cell/src/adapters/git/git.ts
sources:
  - packages/cell/src/adapters/git/git.ts
verifiedAt: ab2abba
---
# Genba commits skip git hooks

Genba commits and pushes with `--no-verify`. A rule enforced only by a husky hook does not apply to them: run it in a line gate or in CI.
