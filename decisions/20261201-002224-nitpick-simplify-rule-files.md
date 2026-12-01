---
scope: nitpick
summary: Group nitpick rules into one markdown file per rule group
why: 21 per-rule micro-files were hard to edit, and builder and doctor roles listed rule groups by hand and had drifted
date: 2026-12-01
---

- `.nitpick/rules/` holds one `.md` per group (coding, general, git, security, testing, typescript) plus `msw-backend-mocks.md`
- Config `ruleFiles` maps a group to its markdown file; programmatic `rules` keep their RuleUnit checks
- Group file bodies are the numbered AODI lists, linking standalone rules and skills with `{{ref:...}}`
- Coding comment rule gained one Keep and one Avoid example
- Builder and doctor roles use `rules: ['*']`, so no rule file is skipped
- No orders group ever existed, so no `orders.md` was written
