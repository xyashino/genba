import { chmodSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRunnerCatalog } from '../adapters/runners/catalog.ts';
import { tempDir } from './support/stub-bin.ts';

const PROMPT_FILE = '.cell/build/prompt.md';
const PROMPT = `Read ${PROMPT_FILE} and follow the instructions in it.`;
const catalog = createRunnerCatalog(async (binary) => binary === 'agy');

const argvOf = (
  name: string,
  permission: 'read' | 'write',
  model?: string,
): string[] => {
  const line = catalog.commandLine(name, PROMPT_FILE, { permission, model });
  return line === undefined ? [] : [line.command, ...line.args];
};

describe('runner catalog', () => {
  it('knows the six CLIs', () => {
    expect(catalog.names()).toEqual([
      'claude',
      'codex',
      'cursor',
      'antigravity',
      'opencode',
      'copilot',
    ]);
  });

  it.each([
    [
      'codex',
      [
        'codex',
        'exec',
        '--dangerously-bypass-approvals-and-sandbox',
        '--json',
        '-m',
        'm1',
        PROMPT,
      ],
    ],
    [
      'cursor',
      [
        'cursor-agent',
        '-p',
        '--force',
        '--trust',
        '--approve-mcps',
        '--output-format',
        'json',
        '--model',
        'm1',
        PROMPT,
      ],
    ],
    [
      'antigravity',
      [
        'agy',
        '--mode',
        'auto',
        '--dangerously-skip-permissions',
        '--output-format',
        'json',
        '--model',
        'm1',
        '-p',
        PROMPT,
      ],
    ],
    ['opencode', ['opencode', 'run', '-m', 'm1', PROMPT]],
    [
      'copilot',
      [
        'copilot',
        '-p',
        PROMPT,
        '--allow-all-tools',
        '--no-ask-user',
        '--trust-folder',
        '--output-format',
        'json',
        '--model',
        'm1',
      ],
    ],
  ])('starts %s headless with the chosen model', (name, argv) => {
    expect(argvOf(name, 'write', 'm1')).toEqual(argv);
  });

  it.each([
    [
      'claude',
      [
        'claude',
        expect.stringContaining(PROMPT),
        '--dangerously-skip-permissions',
        '--model',
        'm1',
      ],
    ],
    [
      'antigravity',
      [
        'agy',
        '--mode',
        'auto',
        '--dangerously-skip-permissions',
        '--model',
        'm1',
        '-i',
        PROMPT,
      ],
    ],
  ])('starts %s with its own command outside headless', (name, argv) => {
    const line = catalog.commandLine(name, PROMPT_FILE, {
      model: 'm1',
      headless: false,
    })!;

    expect([line.command, ...line.args]).toEqual(argv);
  });

  it.each(['codex', 'cursor', 'opencode', 'copilot'])(
    'gives %s the same command headless or not',
    (name) => {
      const headless = catalog.commandLine(name, PROMPT_FILE);

      const plain = catalog.commandLine(name, PROMPT_FILE, { headless: false });

      expect(headless).toEqual(plain);
    },
  );

  it.each([
    ['codex', ['--sandbox', 'read-only']],
    ['cursor', ['--mode', 'plan']],
    ['copilot', ['--deny-tool', 'write']],
    ['claude', ['--disallowedTools', 'Write,Edit,MultiEdit,NotebookEdit']],
  ])('restricts %s in read mode', (name, flags) => {
    expect(argvOf(name, 'read').join(' ')).toContain(flags.join(' '));
  });

  it('tells a writing claude to avoid shell heredocs', () => {
    const [, , prompt] = argvOf('claude', 'write', 'opus');

    expect(prompt).toContain(PROMPT);
    expect(prompt).toContain('Do not write files through shell heredocs');
    expect(argvOf('claude', 'write', 'opus').slice(3)).toEqual([
      '--dangerously-skip-permissions',
      '--output-format',
      'json',
      '--model',
      'opus',
    ]);
  });

  it('tells a read-only claude to write outputs with a heredoc', () => {
    const [, , prompt] = argvOf('claude', 'read');

    expect(prompt).toContain('using a shell heredoc');
  });

  it('keeps claude guidance out of other runners', () => {
    expect(argvOf('codex', 'write').join(' ')).not.toContain('heredoc');
  });

  it('probes the binary name, not the runner name', async () => {
    expect(await catalog.isInstalled('antigravity')).toBe(true);
    expect(await catalog.isInstalled('claude')).toBe(false);
    expect(await catalog.isInstalled('unknown')).toBe(false);
  });

  it('has no command for an unknown runner', () => {
    expect(catalog.commandLine('unknown', PROMPT_FILE)).toBeUndefined();
  });
});

describe('runner output', () => {
  it('reads claude tokens, cost, session id, url and command from a noisy log', () => {
    const log = [
      'warning: something on stderr',
      '{not json',
      'https://claude.ai/code/session_01FPtawZtgpyoezzVzypvGyB',
      JSON.stringify({
        type: 'result',
        session_id: 'e0db879c-69c3-4646-9056-ef0c399a92e6',
        total_cost_usd: 0.14,
        usage: {
          input_tokens: 10,
          output_tokens: 20,
          cache_read_input_tokens: 30,
          cache_creation_input_tokens: 40,
        },
      }),
    ].join('\n');

    expect(catalog.parseOutput('claude', log)).toEqual({
      usage: {
        inputTokens: 10,
        outputTokens: 20,
        cacheReadTokens: 30,
        cacheWriteTokens: 40,
      },
      costUsd: 0.14,
      session: {
        id: 'e0db879c-69c3-4646-9056-ef0c399a92e6',
        url: 'https://claude.ai/code/session_01FPtawZtgpyoezzVzypvGyB',
        command: 'claude --resume e0db879c-69c3-4646-9056-ef0c399a92e6',
      },
    });
  });

  it('reads claude and antigravity session ids from interactive resume hints', () => {
    const claudeLog =
      'Resume this session with:\nclaude --resume e0db879c-69c3-4646-9056-ef0c399a92e6\n';
    const agyLog =
      'Resume with -c (or command below):\nagy --conversation=74268e21-ae4f-4727-a815-1d5e73dc94fb\n';

    expect(catalog.parseOutput('claude', claudeLog)).toEqual({
      session: {
        id: 'e0db879c-69c3-4646-9056-ef0c399a92e6',
        command: 'claude --resume e0db879c-69c3-4646-9056-ef0c399a92e6',
      },
    });
    expect(catalog.parseOutput('antigravity', agyLog)).toEqual({
      session: {
        id: '74268e21-ae4f-4727-a815-1d5e73dc94fb',
        command: 'agy --conversation=74268e21-ae4f-4727-a815-1d5e73dc94fb',
      },
    });
  });

  it('sums codex turns, splits cached input and reads the thread session', () => {
    const started = JSON.stringify({
      type: 'thread.started',
      thread_id: 'thr_123',
    });
    const turn = JSON.stringify({
      type: 'turn.completed',
      usage: { input_tokens: 100, cached_input_tokens: 60, output_tokens: 7 },
    });

    expect(
      catalog.parseOutput('codex', `${started}\n${turn}\n${turn}\n`),
    ).toEqual({
      session: { id: 'thr_123', command: 'codex resume thr_123' },
      usage: {
        inputTokens: 80,
        outputTokens: 14,
        cacheReadTokens: 120,
        cacheWriteTokens: 0,
      },
    });
  });

  it('reads cursor, opencode and copilot sessions and metrics', () => {
    const cursorLog = JSON.stringify({
      type: 'result',
      session_id: 'cur_1',
      total_cost_usd: 0.05,
    });
    const opencodeLog = [
      'https://opncd.ai/s/abc123',
      JSON.stringify({
        sessionID: 'ses_1',
        part: {
          cost: 0.02,
          tokens: { input: 50, output: 15, cache: { read: 10, write: 5 } },
        },
      }),
    ].join('\n');
    const copilotLog = [
      JSON.stringify({ type: 'SessionStart', sessionId: 'cop_1' }),
      JSON.stringify({
        type: 'session.shutdown',
        modelMetrics: {
          'claude-sonnet': {
            usage: {
              inputTokens: 200,
              outputTokens: 40,
              cacheReadTokens: 80,
              cacheWriteTokens: 0,
            },
          },
        },
      }),
    ].join('\n');

    expect(catalog.parseOutput('cursor', cursorLog)).toEqual({
      costUsd: 0.05,
      session: { id: 'cur_1', command: 'cursor-agent --resume cur_1' },
    });
    expect(catalog.parseOutput('opencode', opencodeLog)).toEqual({
      costUsd: 0.02,
      usage: {
        inputTokens: 50,
        outputTokens: 15,
        cacheReadTokens: 10,
        cacheWriteTokens: 5,
      },
      session: {
        id: 'ses_1',
        url: 'https://opncd.ai/s/abc123',
        command: 'opencode -s ses_1',
      },
    });
    expect(catalog.parseOutput('copilot', copilotLog)).toEqual({
      usage: {
        inputTokens: 200,
        outputTokens: 40,
        cacheReadTokens: 80,
        cacheWriteTokens: 0,
      },
      session: { id: 'cop_1', command: 'copilot --resume=cop_1' },
    });
  });

  it.each(['claude', 'codex', 'cursor', 'antigravity', 'opencode', 'copilot'])(
    'omits usage for %s when the log has none',
    (name) => {
      expect(catalog.parseOutput(name, 'plain text\n')).toStrictEqual({});
    },
  );

  it('reads nothing for an unknown runner', () => {
    expect(catalog.parseOutput('unknown', 'plain text\n')).toBeUndefined();
  });
});

describe('runner quota probes', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  const USAGE = JSON.stringify({
    conversation_id: '',
    status: 'SUCCESS',
    command: {
      data: {
        groups: [
          {
            name: 'Gemini Models',
            buckets: [
              {
                remaining_fraction: 0.9289725422859192,
                reset_time: '2026-12-08T17:09:28Z',
              },
              {
                remaining_fraction: 0.7665872573852539,
                reset_time: '2026-12-04T01:54:35Z',
              },
            ],
          },
          {
            name: 'Claude and GPT models',
            buckets: [
              { remaining_fraction: 1, reset_time: '1970-01-01T00:00:00Z' },
            ],
          },
        ],
      },
    },
  });
  const agyOnPath = (body: string): void => {
    const dir = tempDir('agy');
    const path = join(dir, 'agy');
    writeFileSync(path, `#!/bin/sh\n${body}\n`);
    chmodSync(path, 0o755);
    vi.stubEnv('PATH', dir);
  };

  it('reads the tightest agy usage bucket and its reset time', async () => {
    agyOnPath(`printf '%s\\n' '${USAGE}'`);

    expect(await catalog.probeQuota!('antigravity')).toEqual({
      runner: 'antigravity',
      remainingPct: 76,
      resetsAt: '2026-12-04T01:54:35Z',
    });
  });

  it('reads no quota when agy exits non-zero', async () => {
    agyOnPath('exit 1');

    expect(await catalog.probeQuota!('antigravity')).toBeNull();
  });

  it('reads no quota from garbage output', async () => {
    agyOnPath("echo 'Error: not logged in'");

    expect(await catalog.probeQuota!('antigravity')).toBeNull();
  });

  it('reads no quota when the agy binary is missing', async () => {
    vi.stubEnv('PATH', tempDir('empty-path'));

    expect(await catalog.probeQuota!('antigravity')).toBeNull();
  });

  it('reads no quota for a runner without a quota source', async () => {
    expect(await catalog.probeQuota!('claude')).toBeNull();
    expect(await catalog.probeQuota!('codex')).toBeNull();
    expect(await catalog.probeQuota!('unknown')).toBeNull();
  });
});
