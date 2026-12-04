import { describe, expect, it } from 'vitest';
import { createRunnerCatalog } from '../adapters/runners/catalog.ts';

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

// Captured from `claude -p --output-format json` (2.1.336) and `agy -p --output-format json`
// (1.5.23) on a throwaway repo. Ids are replaced; token counts and field shapes are real.
describe('real CLI output', () => {
  const CLAUDE_SESSION = '11111111-2222-4333-8444-555555555555';
  const AGY_CONVERSATION = '22222222-3333-4444-8555-666666666666';
  const claudeHeadless = JSON.stringify({
    type: 'result',
    subtype: 'success',
    is_error: false,
    duration_ms: 1137,
    num_turns: 1,
    result: 'PONG',
    stop_reason: 'end_turn',
    session_id: CLAUDE_SESSION,
    total_cost_usd: 0.00268354,
    usage: {
      input_tokens: 2,
      cache_creation_input_tokens: 12932,
      cache_read_input_tokens: 9444,
      output_tokens: 5,
      service_tier: 'standard',
    },
    modelUsage: { 'claude-haiku-5-5': { inputTokens: 2, outputTokens: 5 } },
    permission_denials: [],
    terminal_reason: 'completed',
  });
  const agyHeadless = JSON.stringify({
    conversation_id: AGY_CONVERSATION,
    status: 'SUCCESS',
    response: 'PONG\n',
    duration_seconds: 2.283472829,
    num_turns: 1,
    usage: {
      input_tokens: 2200,
      output_tokens: 25,
      thinking_tokens: 22,
      cache_read_tokens: 6991,
      total_tokens: 2225,
    },
  });

  it('reads the real claude headless result line', () => {
    expect(catalog.parseOutput('claude', `${claudeHeadless}\n`)).toEqual({
      usage: {
        inputTokens: 2,
        outputTokens: 5,
        cacheReadTokens: 9444,
        cacheWriteTokens: 12932,
      },
      costUsd: 0.00268354,
      session: {
        id: CLAUDE_SESSION,
        command: `claude --resume ${CLAUDE_SESSION}`,
      },
    });
  });

  it('reads the real antigravity result line past its stderr warning', () => {
    const log = [
      'warning: --mode auto is not available for this account; continuing in the default mode.',
      agyHeadless,
      '',
    ].join('\n');

    expect(catalog.parseOutput('antigravity', log)).toEqual({
      usage: {
        inputTokens: 2200,
        outputTokens: 25,
        cacheReadTokens: 6991,
        cacheWriteTokens: 0,
      },
      session: {
        id: AGY_CONVERSATION,
        command: `agy --conversation=${AGY_CONVERSATION}`,
      },
    });
  });
});
