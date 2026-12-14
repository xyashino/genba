---
name: create-pr
description: "Commit the intended changes, push the current branch to origin and open a GitHub pull request (gh) or GitLab merge request (glab) with a repo-style title and body. ONLY activate when the user explicitly asks (e.g. 'create pr', 'open pr', 'create mr', 'open mr'). Never activate automatically."
---

# Create PR

## Activation

Explicit ask only. Finishing a change never means opening a PR.

## Rules

- Never force push: no `--force`, no `--force-with-lease`.
- Never `--no-verify`. When a git hook fails, fix what it reports, commit, and push again.
- Never commit artifacts (logs, build or test output, screenshots, videos) or secrets. Secret or personal data seen: stop and tell the user.
- Follow the repo's commit and attribution rules: read `AGENTS.md` or `CLAUDE.md`, and `.agents/rules/` (`git.md`, `rich-commit.md`) before you commit. Add only the attribution lines those rules and this session require.
- Ask the user in plain words. Name no tools.

## 1. Check the branch

```sh
git branch --show-current
git status -s
git remote get-url origin
```

- On the base branch, or a detached HEAD: ask the user for a branch name using `<type>/<slug>` (e.g., `feat/add-login`, `fix/race-condition`, `refactor/cli-router`), then create it with `git switch -c <branch>`.
- Base branch: the value the user gave. Otherwise the default branch of origin: `git symbolic-ref --short refs/remotes/origin/HEAD` prints `origin/main`. Strip the `origin/` prefix, so the base is `main`: `--base` and `--target-branch` take a branch name. If that fails, ask.
- Look for an open PR or MR on this branch first. If one exists, report its URL and stop.
  - GitHub: `gh pr list --head <branch> --state open --json number,url` (URL is `url`)
  - GitLab: `glab mr list --source-branch <branch> --output json` (URL is `web_url`)

## 2. Commit

- Stage only this PR's files with `git add <path>...`. Never `git add -A` over unrelated changes.
- Commit message: `type(scope): title`, a blank line, then a `- ` list of behaviour changes, as `.agents/rules/rich-commit.md` says.
- Changes not meant for this PR: leave them uncommitted and tell the user.

## 3. Push

```sh
git push -u origin <branch>
```

- Hook failure: fix it, commit the fix, push again.
- Push rejected as non-fast-forward: stop, report it and ask the user. Never force.

## 4. Create the PR or MR

Title: `type(scope): title`, under 72 characters. Body:

```markdown
## Summary

<1-2 sentences: why this change exists>

## Changes

- <concrete change, by package or app>
```

GitHub (`origin` is on GitHub):

```sh
gh auth status
gh pr create --base <base> --head <branch> --title "<title>" --body "<body>" [--draft]
```

GitLab (`origin` is on GitLab):

```sh
glab auth status
glab mr create --source-branch <branch> --target-branch <base> --title "<title>" --description "<body>" --yes [--draft]
```

These flags match Genba's GitLab adapter (`packages/cell/src/adapters/forge/glab.ts`). Nobody has checked them against a live GitLab, so if the command rejects a flag, read `glab mr create --help` and tell the user.

- Auth check fails: tell the user to run `gh auth login` or `glab auth login`. Never log in for them and never print tokens.
- Use `--draft` only when the user asked for a draft.

## 5. Report

- The PR or MR URL the command prints.
- Base and head branches, the title, and whether it is a draft.
- Anything left uncommitted or unpushed, and why.
