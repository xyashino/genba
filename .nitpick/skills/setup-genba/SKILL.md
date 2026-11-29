---
name: setup-genba
description: "Build and install the genba CLI from a Genba checkout, then set up a target git repo with genba init and genba doctor. ONLY activate when the user explicitly asks (e.g. 'use setup-genba', 'install genba', 'set up genba on this repo'). Never activate automatically."
---

# Setup Genba

## Activation

Explicit ask only. Never start setup on your own, even when a repo has no `.genba/` folder.

## Rules

- Ask before you overwrite anything: an existing `genba` binary, `.genba/config.json`, or the lines in `.genba/lines/` that `genba init --force` replaces.
- Never log in for the user (`gh auth login`, `glab auth login`). Tell them to run it.
- Never print tokens or auth details. Report login status as pass or fail only.
- Never edit runner trust or permission settings. The user answers those prompts themselves.
- Do not start the daemon (`genba start`), commit, push or open a PR unless the user asks.
- Warn the user: agents run with their user rights and without permission prompts. Use Genba only on repos they trust.

## 1. Prerequisites

Check each one, report what is missing, and install nothing silently:

```sh
bun --version
git --version
node --version
git remote get-url origin        # genba needs an origin remote
gh auth status                   # GitHub; or: glab auth status (GitLab)
command -v claude                # runner: claude is the verified one
```

The README lists other runners (`codex`, `copilot`, `cursor`, `opencode`, `antigravity`). They are unverified.

If `herdr: true` is set in `.genba/config.json`, a herdr server must be running. Start it as herdr's own docs say (`herdr --help` lists commands).

## 2. Build and install

From the Genba checkout:

```sh
bun install
bun run build                            # compiles apps/genba/dist/genba
command -v genba && ls -l "$(command -v genba)"   # existing install?
node scripts/install.mjs                 # copies to ~/.local/bin/genba
node scripts/install.mjs --prefix <dir>  # copies to <dir>/bin/genba
```

- `scripts/install.mjs` overwrites an existing `genba` without asking. If one exists, ask the user first.
- `PREFIX=<dir>` is the same as `--prefix <dir>`; the flag wins when both are set.
- `DESTDIR` is a staging root, not a second prefix: the script puts the bin dir under it. `DESTDIR=/x` with the default dir installs to `/x/home/<user>/.local/bin/genba`. Leave it unset for a normal install.
- If the install directory is not on `PATH`, the script says so. Tell the user.
- Do not run `scripts/install-release.sh`: there are no published releases.
- Verify with `genba --help`.

## 3. Set up the target repo

```sh
cd <repo>
genba init        # writes .genba/config.json and the lines in .genba/lines/
genba doctor      # checks config, runners, forge login and daemon
```

- Roles are built in. Only `.genba/roles/` holds overrides, and `init` never writes there.
- `init` refuses to run over an existing config. `genba init --force` replaces `.genba/config.json` and the lines; `.genba/roles/` is left alone. Ask first.
- `doctor` exits 1 when a check fails. Fix each `fail` line, and report each `warn`.
- Do not run `genba run`, `genba start` or `genba stop` here unless the user asks.

## 4. Headless server with `herdr: true`

With `herdr: true`, each agent runs in an interactive herdr tab, and Genba does not edit runner trust settings. The user who runs genba must answer these prompts in the pane:

- Claude's folder trust prompt.
- The bypass-mode warning: the Claude runner starts with `--dangerously-skip-permissions`.

Tell the user this. Do not say which folders the trust covers beyond what you have checked.

## 5. Report

- Where `genba` is installed, and whether `genba --help` runs.
- Whether `init` ran or was skipped, and the `doctor` result: each `fail` and `warn` line.
- What the user must do: logins, the trust prompt, the herdr server.
- Anything skipped, and why.
