---
scope: genba
summary: Keep the andon issue link when its update is refused
why: A token that creates but cannot edit issues left a repeat escalation with no issue link on the incident
---

- A refused andon issue update returns the found issue with an `andon issue not updated` warning, on `gh` and `glab`
- The issue text stays as the earlier escalation wrote it until the token can edit issues
