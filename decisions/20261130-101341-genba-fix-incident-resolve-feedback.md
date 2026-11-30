---
scope: genba
summary: Pass the incident summary as rerun feedback without a diagnosis
why: Resolving an escalated incident with no diagnosis rewound the order to a rerun with empty feedback
date: 2026-11-30
---

- `genba incident resolve` uses the written diagnosis, else the one on the incident, else the incident summary as the first rerun station's feedback
- A written diagnosis or one already on the incident still wins over the summary
- The stored incident diagnosis stays empty when none is written
- The summary can end with an escalation `Warning:` line, which the rerun sees as feedback
