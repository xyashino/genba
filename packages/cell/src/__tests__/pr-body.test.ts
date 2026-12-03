import { describe, expect, it } from 'vitest';
import {
  decisionOf,
  deliverySections,
  prTitleOf,
  scrubLocalPaths,
  stripCellPaths,
  summaryOf,
} from '../domain/pr-body.ts';

describe('delivery summary', () => {
  it('takes the Objective section of the order', () => {
    const objective =
      '# Add login\n\nIntro.\n\n## Objective\n\nLet users sign in.\n\n## Scope\n\nNo signup.';

    expect(summaryOf(objective, 'Add login')).toBe('Let users sign in.');
  });

  it('stops the Objective section at the next top-level heading', () => {
    const objective =
      '# Add login\n\n## Objective\n\nLet users sign in.\n\n# Notes\n\nNot a summary.';

    expect(summaryOf(objective, 'Add login')).toBe('Let users sign in.');
  });

  it('falls back to the first paragraph, then to the title', () => {
    expect(summaryOf('# Add login\n\nLet users sign in.', 'Add login')).toBe(
      'Let users sign in.',
    );
    expect(summaryOf('# Add login', 'Add login')).toBe('Add login');
  });
});

describe('delivery title', () => {
  it('takes the subject of the commit message', () => {
    expect(prTitleOf('feat(auth): add login\n\n- a', 'Add login')).toBe(
      'feat(auth): add login',
    );
  });

  it('falls back to the order title when the commit message is empty', () => {
    expect(prTitleOf('  \n', 'Add login')).toBe('chore(genba): Add login');
  });
});

describe('decision entries', () => {
  it('reads summary and why from the frontmatter', () => {
    const text = [
      '---',
      'scope: genba',
      'summary: "Add login to the factory"',
      'why: Users need to sign in before orders run',
      '---',
      '',
      '- Adds the route',
    ].join('\n');

    expect(
      decisionOf('decisions/20261128-100000-genba-add-login.md', text),
    ).toEqual({
      path: 'decisions/20261128-100000-genba-add-login.md',
      summary: 'Add login to the factory',
      why: 'Users need to sign in before orders run',
    });
  });
});

describe('local paths in a handoff', () => {
  it('names the repo root, home folders and root folder without their user', () => {
    const text =
      'Ran /home/ana/shop/make in /home/ana/shop, and /Users/ana/x, /root/tools';

    expect(scrubLocalPaths(text, '/home/ana/shop')).toBe(
      'Ran <repo>/make in <repo>, and ~/x, ~/tools',
    );
  });

  it('replaces other absolute paths and user@host, and keeps URLs', () => {
    const text =
      'at /tmp/claude-1003/-home-ana-shop/x /var/folders/ab/T/y /opt/ci/ana/tool /srv/ana/z ana@buildbox';

    expect(scrubLocalPaths(text, '/srv/shop')).toBe(
      'at [local path] [local path] [local path] [local path] [user@host]',
    );
    expect(
      scrubLocalPaths(
        'log /tmp/run.txt, see https://example.com/docs/a and packages/cell/x.ts',
        '/srv/shop',
      ),
    ).toBe(
      'log [local path], see https://example.com/docs/a and packages/cell/x.ts',
    );
  });

  it('replaces local paths that follow `:`, `>` or `=`', () => {
    const text =
      'error:/tmp/ana/x cwd:/srv/ana/shop cmd >/srv/ana/out PATH=/usr/bin:/opt/ci/ana/bin';

    expect(scrubLocalPaths(text, '/srv/shop')).toBe(
      'error:[local path] cwd:[local path] cmd >[local path] PATH=[local path]:[local path]',
    );
  });

  it('replaces paths wrapped in colour codes', () => {
    const text =
      '\u001b[31m/home/ana/.cache/x.ts\u001b[0m and \u001b[1;33m/tmp/x\u001b[0m';

    expect(scrubLocalPaths(text, '/srv/shop')).toBe(
      '~/.cache/x.ts and [local path]',
    );
  });

  it('keeps URLs whose path has home or Users folders', () => {
    const text =
      'see https://example.com/home/docs/a and https://github.com/o/r/blob/main/Users/guide.md';

    expect(scrubLocalPaths(text, '/srv/shop')).toBe(text);
  });

  it('replaces file URLs and local paths beside a URL', () => {
    const text =
      'open file:///home/ana/x then /home/ana/y, see https://example.com/home/a';

    expect(scrubLocalPaths(text, '/srv/shop')).toBe(
      'open [local path] then ~/y, see https://example.com/home/a',
    );
  });

  it('keeps HTTP routes, slash commands and closing tags in the goal text', () => {
    expect(
      scrubLocalPaths(
        'Add a `/health` endpoint; GET /api/users returns 500',
        '/srv/shop',
      ),
    ).toBe('Add a `/health` endpoint; GET /api/users returns 500');
    expect(scrubLocalPaths('<details>x</details>', '/srv/shop')).toBe(
      '<details>x</details>',
    );
    expect(scrubLocalPaths('Run `/caveman full`', '/srv/shop')).toBe(
      'Run `/caveman full`',
    );
  });

  it('replaces user@IPv4 and local paths attached to short flags', () => {
    expect(
      scrubLocalPaths(
        'ssh ana@10.0.0.5 gcc -L/opt/ci/ana/lib -I/usr/include',
        '/srv/shop',
      ),
    ).toBe('ssh [user@host] gcc -L[local path] -I[local path]');
  });

  it('keeps package versions and action refs, but not user@host', () => {
    expect(
      scrubLocalPaths(
        'bun@1.3.0 actions/checkout@v4 ana@buildbox',
        '/srv/shop',
      ),
    ).toBe('bun@1.3.0 actions/checkout@v4 [user@host]');
  });

  it('replaces user@host after `//` in ssh URLs and a bare `//`', () => {
    expect(
      scrubLocalPaths(
        'push ssh://ana@buildbox/repo.git, git+ssh://ana@10.0.0.5:22/x, clone //ana@buildbox/x',
        '/srv/shop',
      ),
    ).toBe(
      'push ssh://[user@host]/repo.git, git+ssh://[user@host]:22/x, clone //[user@host]/x',
    );
  });

  it('keeps home, Users and root names inside relative paths and routes', () => {
    const text = [
      'src/pages/home/index.tsx',
      'apps/web/src/routes/home/page.tsx',
      'FAIL src/features/home/__tests__/a.test.ts',
      'app/Users/model.ts',
      'packages/x/src/root/a.ts',
      'GET /api/home/feed returns 500',
      'GET /api/root returns 500',
    ].join('\n');

    expect(scrubLocalPaths(text, '/srv/shop')).toBe(text);
  });

  it('still scrubs real home and root paths after `:`, `>`, `=` and short flags', () => {
    expect(
      scrubLocalPaths(
        '/home/ana/x\nerror:/home/ana/x\n>/Users/ana/x\nHOME=/root\n-I/home/ana/include',
        '/srv/shop',
      ),
    ).toBe('~/x\nerror:~/x\n>~/x\nHOME=~\n-I~/include');
  });

  it('also strips internal .cell paths', () => {
    expect(scrubLocalPaths('see .cell/build/report.md', '/srv/shop')).toBe(
      'see genba run file',
    );
  });
});

describe('builder report', () => {
  it('replaces internal .cell paths with a neutral label', () => {
    expect(stripCellPaths('Read `.cell/build/report.md` now')).toBe(
      'Read `genba run file` now',
    );
  });
});

describe('agent runs in delivery body', () => {
  it('renders each step with agent, session id/url/command, cost and usage', () => {
    const body = deliverySections({
      title: 'Add login',
      objective: 'Let users sign in.',
      changes: '- Add login route',
      decisions: [],
      report: '',
      checks: [],
      audit: null,
      stations: [{ stationId: 'plan', status: 'passed', attemptsUsed: 1 }],
      agentRuns: [
        {
          stationId: 'plan',
          attempt: 1,
          status: 'completed',
          runner: 'claude',
          model: 'claude-sonnet-4-6',
          durationMs: 42_000,
          session: {
            id: 'e0db879c-69c3-4646-9056-ef0c399a92e6',
            url: 'https://claude.ai/code/session_01FPtawZtgpyoezzVzypvGyB',
            command: 'claude --resume e0db879c-69c3-4646-9056-ef0c399a92e6',
          },
          costUsd: 0.14,
          usage: {
            inputTokens: 12_400,
            outputTokens: 3_100,
            cacheReadTokens: 48_200,
            cacheWriteTokens: 0,
          },
        },
        {
          stationId: 'build',
          attempt: 1,
          status: 'completed',
          runner: 'copilot',
          model: null,
          durationMs: 75_000,
          session: {
            id: 'cop_1',
            command: 'copilot --resume=cop_1',
          },
          costUsd: null,
          usage: null,
        },
      ],
    });

    expect(body.full).toContain('<summary>Agent runs</summary>');
    expect(body.full).toContain('### Step 1 - `plan` (attempt 1, completed)');
    expect(body.full).toContain('- **Agent:** `claude` / `claude-sonnet-4-6`');
    expect(body.full).toContain(
      '  - **ID:** `e0db879c-69c3-4646-9056-ef0c399a92e6`',
    );
    expect(body.full).toContain(
      '  - **URL:** https://claude.ai/code/session_01FPtawZtgpyoezzVzypvGyB',
    );
    expect(body.full).toContain(
      '  - **Command:** `claude --resume e0db879c-69c3-4646-9056-ef0c399a92e6`',
    );
    expect(body.full).toContain('- **Cost:** `$0.14`');
    expect(body.full).toContain(
      '- **Usage:** `12.4k` in, `3.1k` out, `48.2k` cache read (42s)',
    );
    expect(body.full).toContain('### Step 2 - `build` (attempt 1, completed)');
    expect(body.full).toContain('- **Agent:** `copilot`');
    expect(body.full).toContain('  - **Command:** `copilot --resume=cop_1`');
    expect(body.full).toContain('- **Usage:** (1m 15s)');
  });

  it('omits the Agent runs block when there are no agent runs', () => {
    const body = deliverySections({
      title: 'Add login',
      objective: 'Let users sign in.',
      changes: '- Add login route',
      decisions: [],
      report: '',
      checks: [],
      audit: null,
      stations: [],
      agentRuns: [],
    });

    expect(body.full).not.toContain('Agent runs');
  });
});
