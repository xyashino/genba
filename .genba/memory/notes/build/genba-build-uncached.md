---
title: Keep the genba build uncached
summary: A cached build replays an old commit stamp
paths:
  - turbo.json
sources:
  - turbo.json
  - .genba/memory/decisions/20261130-103019-genba-fix-cached-build-stamp.md
verifiedAt: ab2abba
---
# Keep the genba build uncached

`@repo/genba#build` sets `cache: false`: the binary embeds the commit, which is not part of the turbo cache key.
