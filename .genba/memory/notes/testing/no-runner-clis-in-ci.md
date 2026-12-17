---
title: CI has no runner CLIs
summary: Tests must not probe the real PATH for claude or herdr
paths:
  - apps/genba/src/__tests__/**
  - packages/cell/src/__tests__/**
sources:
  - packages/cell/src/__tests__/support/stub-bin.ts
  - .genba/memory/decisions/20261205-151331-genba-remove-role-lessons.md
verifiedAt: 00a8210
---
# CI has no runner CLIs

A test that passes locally may fail on CI, which has no `claude` or `herdr`. Use `installStub` (emits `#!/bin/sh` on POSIX, `.cmd` shim on `win32`) or `createRunnerCatalog(async () => true)`.
