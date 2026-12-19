---
name: create-order
description: "Writes orders/<slug>.md work orders that Genba imports: correct frontmatter, one parent, verified facts, self-contained body. ONLY activate when explicitly asked to write an order (e.g. 'write an order', 'use create-order'). Never activate automatically."
---

# Create Order

## Activation

Explicit only. Run when the user asks for an order file or names this skill. Never during implementation, planning chat or code questions.

## What an order is

One work order in `orders/<slug>.md`. The user imports it with `genba orders import`. Genba queues it and a builder agent runs the body on a line. The builder sees the body only, not this chat. So the file stands alone: no "as discussed", no "see above", no chat references.

## Format

Frontmatter (YAML), blank line, body.

| Key          | Rule                                                                                                                                                                                            |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `title`      | One line. Quote it if it contains `: ` or ` #`. Always set it. First `# ` heading is the fallback, then the slug.                                                                               |
| `line`       | Name of a file in `.genba/lines/`. Always set it. Omitted: `defaults.line` in `.genba/config.json`, else `standard`.                                                                            |
| `type`       | Optional. Conventional commit type (`feat`, `fix`, `docs`, `style`, `refactor`, `perf`, `test`, `build`, `ci`, `chore`, `revert`). Branch becomes `<type>/<slug>`; omitted uses `genba/<slug>`. |
| `priority`   | `low`, `medium` (default), `high`, `critical`.                                                                                                                                                  |
| `depends_on` | Optional. Slug of one parent order. Alias `parent`; `depends_on` wins if both are set.                                                                                                          |
| `plan`       | Optional. Plan id, free text.                                                                                                                                                                   |
| `status`     | Leave out. Default `queued`. Only `queued` orders are imported.                                                                                                                                 |

- File name `<slug>.md`. Slug = file name without `.md`: lowercase letters, digits and hyphens, starts with a letter or digit (`^[a-z0-9][a-z0-9-]*$`). No dots, underscores or capitals.
- Unknown keys are ignored silently. Do not add `model` or `runner`: pick a `line`.
- A slug already imported is skipped and edits to its file are not applied. New work gets a new slug.
- `depends_on`: parent must be in the same batch or already imported. No self-parent, no cycle, no duplicate slug in a batch.

## Pick the line

- Read each `description` in `.genba/lines/*.yml` before choosing. Pick the line whose description fits the order.
- Never invent a line name, runner or model. Those live in line files, not in orders.

## Facts and checks

- Read only what the facts need: targeted `grep`, `ls`, `package.json`, the files the change touches. No whole-repo scans.
- Checked fact: state it as a fact, with its path.
- Unchecked claim: put it under `Verify first`. Never guess.
- Commands and checks come from the repo (`package.json` scripts, the repo's agent docs). Never invent one.

## Size and chains

- One order = one reviewable change.
- Split a file move from a behaviour change.
- Task list with independent items: one order per item.
- One parent per order. Fan-out is fine. Fan-in is not: chain the orders (`a` -> `b` -> `c`) or merge them into one.
- Large feature: ordered set in `orders/`. Shared contracts first, consumers depend on them.

## Body

- Start with `## Objective`: what is built, fixed or changed, in one or two sentences.
- Describe observable behaviour: inputs, outputs, names, paths, errors. No code dumps.
- End with `## Done when`: checkable items. Each is a command result or an observable state. Use the repo's own checks.
- Checked facts stated as facts. Unchecked claims under `## Verify first`, written as a check the builder runs before coding.
- Unmade choices under `## Open decisions`, each with the default taken.
- A choice that changes scope or is hard to undo: ask the user before writing the order. Do not write it on a guess.
- `## Out of scope` when a neighbour could creep in. `## Unchanged` is required for refactors.
- Optional sections (`Context`, `Verify first`, `Open decisions`, `Out of scope`, `Unchanged`): delete the heading when empty.
- No secrets, tokens, credentials, personal data or real customer data.
- ASCII, short, no emoji, no filler.

## Templates

| Template                                                                                                                                      | Use for                                                            |
| --------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| [feature.md](references/feature.md)                                                                                                           | new behaviour                                                      |
| [bugfix.md](references/bugfix.md)                                                                                                             | wrong behaviour: Reproduction, Expected, Actual                    |
| [refactor.md](references/refactor.md)                                                                                                         | same behaviour, new structure: Unchanged                           |
| [chore.md](references/chore.md)                                                                                                               | docs, config, tooling, dependency bumps                            |
| [set/add-contract.md](references/set/add-contract.md), [set/add-api.md](references/set/add-api.md), [set/add-ui.md](references/set/add-ui.md) | multi-order set: shared contract first, consumers chained after it |

Copy the template to `orders/<slug>.md`. For a set, copy every file and rename the slugs and `depends_on` to fit the feature.

## Finish

1. Write the file(s) under `orders/`.
2. Re-read each file against Format: keys, `priority`, `status` (absent or `queued`), slug equals file name, parent exists, no cycle, body starts with `## Objective`, `## Done when` present, no chat references, no secrets.
3. Report: files written, order of work (which order first, the chain), choices the user should check (defaults, open decisions, unchecked facts).

## Guardrails

- Do not implement, import or run anything unless the user asks.
- Edit this skill only in `.nitpick/skills/create-order/`, then `bun run nitpick:sync`. `.agents/` is generated.
