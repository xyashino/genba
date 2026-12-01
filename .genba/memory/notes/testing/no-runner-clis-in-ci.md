---
title: CI has no runner CLIs
summary: Tests must not probe the real PATH for claude or herdr
paths:
  - apps/genba/src/__tests__/**
  - packages/cell/src/__tests__/**
sources:
  - .genba/lessons/builder.md
  - packages/cell/src/__tests__/support/stub-bin.ts
verifiedAt: ab2abba
---
# CI has no runner CLIs

A test that passes locally may fail on CI, which has no `claude` or `herdr`. Use `installStub` or `createRunnerCatalog(async () => true)`.
