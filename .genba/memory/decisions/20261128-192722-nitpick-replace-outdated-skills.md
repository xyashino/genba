---
scope: nitpick
summary: Remove outdated skills and add setup-genba and supervise-orders
why: Seven skills used the old sf/HQ factory or missing apps; each was removed or replaced with Genba CLI guidance
date: 2026-11-28
---

- Delete `async-implement`, `feature-workflow`, `run-workflow`, `plan-domain`, `plan-fe` (no replacement: Cells and orders cover them, or their apps are missing)
- Replace `boss-factory` with `supervise-orders`: uses only the `genba` CLI (queue, watch, incident, resolve, report); never skips stations, escalates only when a human is needed, never reads secrets
  - Resolve only when the order is `blocked`; `escalate` re-runs the escalate station and leaves the incident open
  - `watch --full` needs no daemon; `import` and `run` start the daemon, `run` also scales to one cell
  - `watch` and `watch --full` run until Ctrl+C, so the skill polls `queue` and `order`; at 0 cells it asks before `start` or `scale`
- Replace `factory-install` with `setup-genba`: explicit activation, prerequisites, build, `scripts/install.mjs`, `genba init`, `genba doctor`; never logs in or edits runner trust
  - `init` writes config and lines only; `--force` leaves `.genba/roles/` alone
  - `DESTDIR` is a staging root prepended to the bin dir; only `PREFIX` equals `--prefix`
- Rewrite `create-pr`: branch check, commit intended files, `git push -u origin`, `gh` or `glab`, no force push, report the URL; drops the `ask_question` tool and the `file:///` link
  - Base branch strips `origin/` from the `origin/HEAD` result
  - Existing PR check prints the URL: `gh pr list --json number,url`, `glab mr list --output json` (`web_url`)
- `sloth`: `TodoWrite` becomes a plain todo list
- `witch-doctor`: `find-circular-deps.js` renamed to `.cjs` (the `.js` file failed with `require is not defined` under the root `"type": "module"`); paths and tool names made generic
- `evidence`: `rules/ui.md` and `rules/security.md` now point at repo rules and `.agents/rules/security.md`
- `plan-be`: drops the `auth-callback` example name, which exists nowhere in the repo
- `.nitpick/config.ts` lists the 15 skills on disk
- New `packages/nitpick/src/__tests__/skills-repo.test.ts`: config matches disk, no `file:` or missing relative links, no removed names, no missing repo paths
- New `packages/nitpick/turbo.json`: `test` task reads `.nitpick/**`, so skill edits invalidate the cache
