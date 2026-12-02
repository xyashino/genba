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
- Layout delivered body: Summary, Changes, Decision, Verification, then collapsed Work order, Builder report, Audit output, Stations
- Republish replaces only text between genba markers; missing or broken markers keep the description, send no body and warn
- Title: WIP replaced on delivery, hand-edited title kept; a title with two dashes is recognised as genba's own
- Andon title: kept when a person edits it, even with the `genba andon:` prefix
- Size limits shorten collapsed sections first, then Changes, Decision and Summary, and say so; still too large keeps the description and warns, no throw after push
- Inserted text neutralises setext underlines, `<h1>`-`<h6>`, headings in quotes and lists; Objective summary stops at the next top-level heading
- Delivery and escalation warnings reach the timeline with the result, so `genba run` prints them
- Tests: fake `gh` and `glab` cover layout, human edits, size and secrets; e2e checks the secret path and the warning in one-off output
- Document in `docs/lines-and-roles.md`; the filter cannot catch every secret
