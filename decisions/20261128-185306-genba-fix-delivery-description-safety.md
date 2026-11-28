---
scope: genba
summary: Fix delivered description headings, titles and long summaries
why: Audit blockers: titles with dashes, long summaries throwing, setext and HTML headings, missing e2e proof
date: 2026-11-28
---

- Title record percent-encodes `-` so a title with `--` is recognised as genba's own on republish
- Summary and andon Failure shrink last with a note instead of failing the fit
- Inserted text neutralises setext underlines, `<h1>`-`<h6>`, and headings inside quotes and lists
- Objective summary stops at the next top-level heading
- e2e checks the tested commit and audit verdict in the delivered body
- e2e checks a hand-written PR body is kept and the delivery warning reaches the job summary
- Unit tests for both forges cover title dashes, injected headings and huge summary and andon bodies
- `docs/lines-and-roles.md` lists the new neutralised heading forms and shrink order
