---
title: Add prompt-less interactive launch and terminal profile to runners
line: standard
type: feat
priority: medium
plan: herdr-templates-sync
---

## Objective

Extend `RunnerAdapter` and `RunnerCatalogPort` in `packages/runners` with `interactiveLaunch(name, options)` returning a prompt-less interactive CLI command, shell-quoted `command` string for `sh`, and `herdr-core` terminal profile metadata (`ready`, `submit`, `stop`, `pasteGapMs`).

## Context

- `packages/runners/src/runner.port.ts` defines `RunnerCatalogPort.commandLine(name, promptFile, options)`, which always embeds `promptFile` in argv.
- `herdr-core` templates (`~/.config/herdr-core/templates/*.md`) launch an interactive agent via `command:` (executed through `sh`) and paste the opening instructions + task after startup readiness (OSC 7501 status report or `ready: quiet`).
- Current adapters in `packages/runners/src/`:
  - `claude.ts` (`claude`, `restrictsReadMode: true`): has `buildInteractiveCommand` with `--dangerously-skip-permissions`, `--disallowedTools Write,Edit,MultiEdit,NotebookEdit` (read mode), and `--model <model>`.
  - `antigravity.ts` (`agy`, `restrictsReadMode: false`): has `buildInteractiveCommand` with `--new-project --mode auto --dangerously-skip-permissions [--model <model>] -i <prompt>`.
  - `codex.ts` (`codex`), `cursor.ts` (`cursor-agent`), `opencode.ts` (`opencode`), `copilot.ts` (`copilot`): currently define `buildHeadlessCommand` only.
- `packages/runners` depends only on `@repo/host` and `zod` (enforced by `packages/runners/package.json`).

## Verify first

- Check installed CLI `--help` (or docs) for `agy`, `codex`, `cursor-agent`, `opencode`, and `copilot` to confirm their exact prompt-less interactive flags (model flag, permission/approval flags) and whether each emits OSC 7501 status reports natively (if not, set `ready: 'quiet'`).
- Confirm whether `agy --new-project --mode auto --dangerously-skip-permissions [--model <model>]` opens an interactive session without `-i <prompt>`.

## Requirements

- In `packages/runners/src/runner.port.ts`, add public types:
  - `InteractiveLaunchOptions`: `{ model?: string; permission?: 'read' | 'write' }`.
  - `TerminalProfile`: `{ ready?: 'quiet'; submit?: string; stop?: string; pasteGapMs?: number }`.
  - `InteractiveLaunchSpec`: `{ command: string; args: readonly string[]; shellCommand: string; terminal?: TerminalProfile }`.
  - Add `interactiveLaunch(name: string, options?: InteractiveLaunchOptions): InteractiveLaunchSpec | undefined` to `RunnerCatalogPort`.
- In `packages/runners/src/runner.ts`, extend `RunnerAdapter` with:
  - `buildInteractiveLaunch?(spec: { model?: string; permission: 'read' | 'write' }): string[]`
  - `terminalProfile?: TerminalProfile`
- Implement a POSIX `sh` quoting helper in `packages/runners/src/catalog.ts` (or dedicated helper module in `packages/runners/src/`) that formats `[command, ...args]` into `shellCommand`:
  - Plain tokens matching `/^[A-Za-z0-9_./:@=+-]+$/` stay unquoted.
  - Any other token (including empty string, spaces, quotes, `$`, `;`, `|`, `&`, etc.) is single-quoted with embedded `'` escaped as `'\''`.
- Implement `buildInteractiveLaunch` on all 6 adapters (`claude.ts`, `antigravity.ts`, `codex.ts`, `cursor.ts`, `opencode.ts`, `copilot.ts`):
  - `claude`: `['claude', ...permissionArgs, ...modelArgs]` (never embeds prompt text).
  - `antigravity`: `['agy', '--new-project', '--mode', 'auto', '--dangerously-skip-permissions', ...modelArgs]` (adjusted per `Verify first` if needed).
  - `codex`, `cursor`, `opencode`, `copilot`: interactive command with permission and model flags (no `-p`/`exec`/`run` prompt-only subcommands unless required by CLI).
  - Set `terminalProfile` where a CLI does not report OSC 7501 (`ready: 'quiet'`) or requires non-default `submit`/`stop`/`pasteGapMs`.
- Default `permission` in `interactiveLaunch` to `'write'` when omitted (matching `commandLine`).
- Return `undefined` for unknown runner names or adapters without `buildInteractiveLaunch`.
- Add unit tests in `packages/runners/src/__tests__/runners.test.ts` covering:
  - `interactiveLaunch` for every built-in runner (default, `permission: 'read'`, `permission: 'write'`, with/without `model`).
  - `shellCommand` escaping for model names or flags containing spaces, quotes, and shell metacharacters.
  - Unknown runner returns `undefined`.
  - TypeScript public interface checks on `RunnerCatalogPort.interactiveLaunch` and `InteractiveLaunchSpec`.
- Add one ADR entry in `.genba/memory/decisions/` following `.agents/rules/decision-log.md`.

## Open decisions

- `copilot` / `cursor` / `opencode` / `codex` OSC 7501 support | default: set `terminalProfile: { ready: 'quiet' }` for any CLI not confirmed to emit OSC 7501 natively.

## Out of scope

- Changing `buildHeadlessCommand`, `buildInteractiveCommand`, or `commandLine` behavior for existing Genba station runs.
- Generating or writing `herdr-core` template files (handled in follow-up orders).
- Adding new runner binaries beyond the existing 6 adapters.

## Done when

- [ ] `createRunnerCatalog().interactiveLaunch(name, options)` returns `{ command, args, shellCommand, terminal }` for all 6 runners with model and permission flags applied and no prompt argument
- [ ] `shellCommand` safely quotes arguments containing spaces, quotes, or shell metacharacters for `sh`
- [ ] Unknown runner returns `undefined`
- [ ] Tests cover all behaviors above through the public `RunnerCatalogPort` interface
- [ ] `bun run --filter @repo/runners test` passes
- [ ] `bun run --filter @repo/runners lint` passes
- [ ] `bun run --filter @repo/runners check-types` passes
- [ ] `bun run format:check` and `bun run nitpick:check` pass
