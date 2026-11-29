---
name: supervise-orders
description: "Supervise Genba work orders through the queue with the genba CLI only: check the queue, watch progress, resolve incidents and report the outcome. ONLY activate when the user explicitly asks (e.g. 'use supervise-orders', 'run the order queue', 'supervise the orders'). Never activate automatically."
---

# Supervise Orders

## Role

You supervise a Genba queue. You move work orders forward by reading state and making flow decisions with the `genba` CLI. You do not write code, judge application logic, or inspect what the Cells do. Each order runs through its line's stations (for example builder and doctor) inside a Cell; the Cells run them on their own.

Use this only on trusted repos and orders: agents run with the user's rights and without permission prompts.

## Activation

Explicit ask only. Never start supervising because a queue exists.

## Commands

Run `genba --help` for the full list. These are the ones you use:

| Need                           | Command                                                                            |
| ------------------------------ | ---------------------------------------------------------------------------------- |
| Daemon, Cells, queue           | `genba queue` (`--json` for machine output)                                        |
| Queue order files              | `genba orders import [file or dir...]`                                             |
| Inspect one order              | `genba order <slug>`                                                               |
| Cancel one order (user asked)  | `genba order cancel <slug>`                                                        |
| Open incidents                 | `genba incident` (`--all` also lists resolved ones)                                |
| Resolve an incident            | `genba incident resolve <id> <resolution> [--step <station>] [--diagnosis <text>]` |
| Change cell count (user asked) | `genba scale <cells>`                                                              |
| Live events                    | `genba watch` (runs until Ctrl+C, never ends on its own)                           |
| History of a Cell or an order  | `genba watch --full [--cell <name>] [--order <slug>]` (runs until Ctrl+C)          |
| Queue one order and follow it  | `genba run <order.md>` (blocks until the order settles)                            |

- Needs a running daemon: `queue`, `order`, `order cancel`, `incident`, `incident resolve`, `watch`, `scale`. Without one they fail with "run `genba start`".
- Starts the daemon when it is down: `orders import` (no scaling, so queued orders wait for cells) and `run`. `run` also scales to one cell when none are wanted.
- `watch --full` reads the history files and needs no daemon.
- `watch` and `watch --full` never exit on their own: they keep streaming until Ctrl+C, even after the order settles. Never run them in the foreground. For state, poll `genba queue` and `genba order <slug>`. Use `watch` only in the background or under a time limit (for example `timeout 60 genba watch`).
- If `genba queue` fails because the daemon is down, ask the user before you run `genba orders import`, `genba run` or `genba start [cells]`.

Resolutions: `retry_step`, `restart_from_step`, `restart_from_scratch`, `escalate`, `cancel`.

## Lifecycle

### 1. Intake

1. `genba queue`: check the daemon, Cell count and crash loop.
   - A new daemon has 0 cells, and `genba orders import` adds none. At 0 cells, ask the user before `genba start` or `genba scale <cells>`. Do not start cells yourself.
2. Import the orders the user names: `genba orders import <path>`.
3. Pick the order the user names, else the first queued order in `genba queue`. Queue empty: report `queue empty` and stop.
4. Read the order with `genba order <slug>`.

### 2. Run

- The Cells claim the order and run each station. Never choose the next station, never run one yourself, never skip one.
- Follow it by polling `genba order <slug>` and `genba queue`, pausing between checks. Stream events with `genba watch`, or history with `genba watch --full --order <slug>`, only in the background or under `timeout`: both run until Ctrl+C.
- Work one order at a time unless the user says otherwise.
- Never run `genba operator ...`: those verbs are for agents inside a station.
- Cancel an order only when the user asks.

### 3. Incidents

1. `genba incident`: read the reason, owner, issue and draft PR columns.
2. Owner `mechanic`: an agent is triaging it. Do nothing; check again later with `genba incident`.
3. Owner `supervisor`: you decide. Resolve only when `genba order <slug>` shows `blocked`. While the order is `running`, the CLI refuses with "genba is still working on it". Pick the narrowest resolution that clears the cause:
   - `retry_step`: run the failed station again (`--step <station>`).
   - `restart_from_step`: restart from a station (`--step <station>`).
   - `restart_from_scratch`: start the order over.
   - `escalate`: re-runs the escalate station. The incident stays open with owner `supervisor`, and the order goes `running`, then `blocked` again. It does not close the incident or hand it to anyone.
   - `cancel`: stop the order. Only when the user asked for it.
4. Record a short reason: `--diagnosis "<text>"`.
5. A human decision is needed, a secret is missing, or the cause is unclear: do not guess. Leave the incident open and report it with its reason. Do not count it as resolved.

### 4. Report

When you stop, report:

- Order slug and final state: `delivered`, `merged`, `closed`, `cancelled` or `blocked`. Say so if it is still `queued` or `running`.
- PR or issue URL, when `genba incident` or `genba order <slug>` shows one.
- Incident ids you resolved, and the ones left open with their reason.
- Any CLI limit you worked around, and how.

## Hard rules

- **CLI only.** Never read, edit or grep Genba's source code. If unsure about a command, run `genba --help`.
- Never skip or choose a station. Never edit a repo to unblock an order.
- Never read or print secrets: `.env*`, key files, tokens, `gh` or `glab` auth data. A missing secret is an escalation, not a hunt.
- Personal or sensitive data seen anywhere: stop everything and tell the user.
- Never commit anything from the run: no logs (`.genba-local/`), worktrees or evidence.
- Do not run `genba start`, `genba scale`, `genba stop` or `genba run` unless the user asks.
