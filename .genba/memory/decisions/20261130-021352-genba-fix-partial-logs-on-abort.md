---
scope: genba
summary: Archive partial station logs when a job is stopped or aborted
why: Interrupted jobs lost their prompts and step logs, so a stopped run could not be inspected afterwards
---

- Stopped and aborted jobs run `archive()` before returning, so `.cell/<station>/` and hook logs reach `.genba-local/runs/`
- A stopped job still reports nothing to `/jobs/:id/complete`; an archive error only adds an `archive failed` timeline note
- Removed the outdated `station-logs-lost-after-delivery` issue, since completed stations already archived their logs
