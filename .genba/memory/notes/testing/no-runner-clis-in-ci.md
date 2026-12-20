---
title: CI has no runner CLIs
summary: Tests must not probe the real PATH for claude or herdr
paths:
  - apps/genba/src/__tests__/**
  - packages/cell/src/__tests__/**
  - packages/runners/src/__tests__/**
sources:
  - packages/cell/src/__tests__/support/stub-bin.ts
  - packages/runners/src/catalog.ts
  - .genba/memory/decisions/20261205-151331-genba-remove-role-lessons.md
  - .genba/memory/decisions/20261217-222628-runners-add-runtimes-models-exec.md
verifiedAt: 1b469b0
---

# CI has no runner CLIs

A test that passes locally may fail on CI, which has no `claude`, `opencode`, `agy`, or `herdr`. Use `installStub` or `createRunnerCatalog(binaryProbe, commandProbe)` with fake probes so neither binary lookup nor `models()` spawns real CLIs.
