---
scope: genba
summary: Make delivered PR bodies readable and safe
why: Reviewers see changes and verification first; publishing never destroys human edits or posts secrets
date: 2026-11-28
---

- Add `packages/line/src/secrets.ts`: scan and redact private key, GitHub, GitLab, AWS, Anthropic and OpenAI tokens
- Scan commits (message, paths, added lines), PR/MR and issue text before any push or publish; a finding stops it with kind and location, never the value
- Escalation also scans the Builder report; a finding stops its WIP push and publish
- Redact at sinks: timeline, process log, outcome, run files, log tails, forge CLI errors, incident diagnosis; refuse orders with a secret at import
- Store check and audit evidence per step in `step_evidence` (migration 0003); cleared when a step goes back to pending
- Layout delivered body: Summary, Changes, Decision, Verification, then collapsed Audit output, Work order, Builder report, Stations
- Republish replaces only text between genba markers; missing or broken markers keep the body and warn
- Title: WIP replaced on delivery, hand-edited title kept; size limits shorten collapsed sections first and say so
- Tests: fake `gh` and `glab` cover layout, human edits, size and secrets; e2e checks the secret path end to end
- Document in `docs/lines-and-roles.md`; the filter cannot catch every secret
