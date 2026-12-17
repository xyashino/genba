---
scope: genba/cell
summary: Keep terminal color capability vars in childEnvOf and herdr panes
why: childEnvOf dropped COLORTERM and non-TTY daemon TERM=dumb overwrote herdr PTY TERM
tags: [cell, runners, herdr, env]
---

- Add `COLORTERM`, `TERM_PROGRAM`, and `TERM_PROGRAM_VERSION` to `BASE_ENV` in `child-env.ts`
- Keep `herdr` pane `TERM` and `COLORTERM` when daemon has `TERM=dumb` or omits `COLORTERM`, still filtering tokens via `env -i`
- Add behavior tests in `child-env.test.ts` and `herdr-runner.test.ts`
