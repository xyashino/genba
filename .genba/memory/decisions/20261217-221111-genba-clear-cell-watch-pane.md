---
scope: genba/line
summary: Clear Cell watch pane before starting watcher
why: Hide shell prompt and echoed command from the Cell logs view
date: 2026-12-17
---

- Prefix the generated Cell watcher command with `clear`
- Keep shell prompt available if the watcher exits
- Preserve quoting for the Genba executable and watcher arguments
