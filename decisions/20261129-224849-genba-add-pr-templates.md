---
scope: genba
summary: Add PR template and blocked-work handoff resume details
why: Repos own their PR layout, and whoever takes over blocked work needs the failure and the exact resume command
date: 2026-11-29
tags: [pr-template, handoff, andon, delivery]
---

- Add `.genba/templates/pr.md` (`PR_TEMPLATE_PATH`) for GitHub PR and GitLab MR bodies; `genba init` writes it and keeps an edited file unless `--force`
- Render the delivered body from the template: `{{summary}}`, `{{changes}}`, `{{decision}}`, `{{verification}}`, `{{audit_output}}`, `{{work_order}}`, `{{builder_report}}`, `{{stations}}`
- Rendering: an empty value removes its line or collapsed block; a heading whose section held a placeholder and now holds only blank lines and thematic breaks is dropped; static text and inserted values stay
  - Blank lines between template items collapse to one; inserted values keep their blank lines
- Template text is read with CRLF and lone CR as LF, and HTML comments are removed (genba markers too), before the check and the render; the size limit is measured after that
- Template grammar: each line is blank, a lone `{{name}}`, an ATX heading with static text, a thematic break after a blank line, a built-in collapsed block, or static text; anything else is a problem naming its line
  - Refused: setext headings, code fences, raw HTML (`<h2>`, second or nested `<summary>`/`<details>`), placeholders inline, in lists or in headings, `===` and `-` underlines, a rule directly under a line
- Missing template file uses the built-in default, the one exception to no built-in fallback for repo files
- Invalid template (unknown, malformed or repeated placeholder, empty, over 16 KiB) stops delivery before any push with an `env_error` naming the file and each problem
  - A refused collapsed block also names each unknown or malformed placeholder inside it
- Delivery and escalation scan the raw template text and raw Builder report before any push, so a secret in text the layout drops still stops it
  - Escalation also scans the raw goal, failure and diagnosis, so a token inside a scrubbed path still stops it
- `genba doctor` gets a `pr template` check that names each problem
- Blocked handoff in draft PR/MR and andon issue: goal, completed stations with their checkpoint change, reason, failed station, failure, diagnosis, incident id, resume command and valid resolutions
- Handoff scrubs repo root, home folders, `user@host` and `user@IPv4` (also after `//` in `ssh://` URLs), and `.cell/` paths
  - Absolute paths under system roots (`/tmp`, `/var`, `/opt`, `/srv`, ...) also after `:`, `>`, `=`, and attached to `-L`/`-I`; a route starting with one of these names is replaced too
  - `/home/<user>`, `/Users/<user>` and `/root` count only where an absolute path starts; `pages/home`, `/api/root` and routes like them are kept
  - ANSI colour codes are removed before the scrub, so a coloured path is replaced too
  - Routes, slash commands and closing tags are kept; `http(s)://` URLs are kept, `file://` URLs are replaced
  - Other roots, bare host names and hosts inside URLs are not detected
  - `run --once` handoff has no resume command
- `genba --help` lists the incident resolutions from the same constant the handoff uses
- No `{{verification}}` in the template: `## Verification` with the recorded runs is appended when there are any; a template cannot add a passed check
- Verification guard: a `Verification` heading must read exactly so and hold `{{verification}}`; the section holding `{{verification}}` allows only that bare placeholder, rules, blanks and built-in collapsed blocks
  - Subheadings and other bare placeholders there are refused; bold pseudo-headings, block-quoted headings and text in other sections are not checked
- Collapsed blocks in the verification section use `Audit output`, `Work order`, `Builder report` or `Stations` and hold one placeholder other than `{{verification}}`, so no passed check can be written as a label
