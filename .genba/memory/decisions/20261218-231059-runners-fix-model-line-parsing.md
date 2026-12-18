---
scope: runners
summary: Preserve whitespace parsing in runner model listings
why: Model IDs and display names are separated by actual whitespace in CLI output
sources:
  - packages/runners/src/runner.ts
---

- Match model names and display labels using JavaScript whitespace escapes
- Keep ANSI and carriage-return cleanup before parsing model rows
