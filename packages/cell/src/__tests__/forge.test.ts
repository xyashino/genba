import { describe, expect, it } from 'vitest';
import { INCIDENT_RESOLUTIONS } from '@repo/contracts/enums';
import { blocksBody } from '../domain/description.ts';
import type { PrCheck } from '../domain/ci.ts';
import { deliverySections, escalationSections } from '../domain/pr-body.ts';
import type { DeliveryFacts, EscalationFacts } from '../domain/pr-body.ts';
import { detectForgeRemote } from '../adapters/forge/detect.ts';
import { createGhForge } from '../adapters/forge/gh.ts';
import { createGlabForge } from '../adapters/forge/glab.ts';
import { createForgeRouter } from '../adapters/forge/router.ts';
import { ForgeError } from '../ports/forge.port.ts';
import { createFakeForge } from './support/forge-fixture.ts';
import type { FakeItem } from './support/forge-state.ts';

const FORGES = [
  { binary: 'gh', create: createGhForge, mr: 'pull', prCommand: 'pr' },
  {
    binary: 'glab',
    create: createGlabForge,
    mr: '-/merge_requests',
    prCommand: 'mr',
  },
] as const;

// Built at runtime so the repo's own scans never see a whole token in source.
const FAKE_GITHUB_TOKEN = 'ghp_' + 'a'.repeat(36);
const GENBA_START = '<!-- genba:start -->';
const GENBA_END = '<!-- genba:end -->';
const CHECKS: Record<
  'gh' | 'glab',
  { fixture: Partial<FakeItem>; outcomes: PrCheck[] }
> = {
  gh: {
    fixture: {
      rollup: [
        {
          __typename: 'CheckRun',
          name: 'build',
          status: 'COMPLETED',
          conclusion: 'SUCCESS',
        },
        {
          __typename: 'CheckRun',
          name: 'lint',
          status: 'COMPLETED',
          conclusion: 'FAILURE',
        },
        {
          __typename: 'CheckRun',
          name: 'e2e',
          status: 'IN_PROGRESS',
          conclusion: '',
        },
        { __typename: 'StatusContext', context: 'ci/legacy', state: 'SUCCESS' },
      ],
    },
    outcomes: [
      { name: 'build', outcome: 'passing' },
      { name: 'lint', outcome: 'failing' },
      { name: 'e2e', outcome: 'pending' },
      { name: 'ci/legacy', outcome: 'passing' },
    ],
  },
  glab: {
    fixture: {
      pipeline: { id: 7, status: 'failed' },
      jobs: [
        { name: 'build', status: 'success' },
        { name: 'lint', status: 'failed' },
        { name: 'docs', status: 'skipped' },
        { name: 'e2e', status: 'running' },
        { name: 'unit', status: 'failed', retried: true },
        { name: 'unit', status: 'success' },
      ],
    },
    outcomes: [
      { name: 'build', outcome: 'passing' },
      { name: 'lint', outcome: 'failing' },
      { name: 'e2e', outcome: 'pending' },
      { name: 'unit', outcome: 'passing' },
    ],
  },
};

const setup = (forge: (typeof FORGES)[number]) => {
  const fake = createFakeForge(forge.binary);
  const port = forge.create(fake.process);
  const pr = {
    cwd: fake.cwd,
    branch: 'genba/add-login',
    baseBranch: 'main',
    title: 'feat(auth): add login',
    body: blocksBody([
      { heading: 'Summary', text: 'Adds login. $HOME `ticks` "quotes"' },
    ]),
    draft: false,
  };
  const andon = {
    cwd: fake.cwd,
    orderSlug: 'add-login',
    title: 'genba andon: Add login',
    body: [{ heading: 'Failure', text: 'quality gate failed' }],
  };
  return { fake, port, pr, andon };
};

const delivery = (overrides: Partial<DeliveryFacts> = {}, template?: string) =>
  deliverySections(
    {
      title: 'feat(auth): add login',
      objective: 'Let people log in.',
      changes: '- Adds the login form',
      decisions: [],
      report: 'Built the form.',
      checks: [],
      audit: null,
      stations: [],
      ...overrides,
    },
    template,
  );

const handoffOf = (
  overrides: Partial<EscalationFacts> = {},
): EscalationFacts => ({
  slug: 'add-login',
  title: 'Add login',
  objective: 'Let people log in.',
  reason: 'step_retries_exhausted',
  stationId: 'quality-gate',
  summary: 'quality gate failed',
  diagnosis: 'broken.txt breaks make test',
  incidentId: 'inc-7',
  resumable: true,
  completed: [
    {
      stationId: 'build',
      subject: 'feat(auth): add login form',
      changes: '- Adds the login form',
    },
  ],
  draftPrUrl: null,
  ...overrides,
});

const headingsOf = (body: string): string[] =>
  body.split('\n').filter((line) => /^## /.test(line));

describe.each(FORGES)('$binary forge', (forge) => {
  it('opens a ready PR and returns its URL and number', async () => {
    const { fake, port, pr } = setup(forge);

    const ref = await port.publishPr(pr);

    expect(ref).toEqual({
      url: expect.stringContaining(`/${forge.mr}/1`),
      number: 1,
      warnings: [],
    });
    expect(fake.read().prs).toMatchObject([
      {
        draft: false,
        baseBranch: 'main',
        title: pr.title,
        body: expect.stringContaining('Adds login. $HOME `ticks` "quotes"'),
      },
    ]);
  });

  it('opens a draft PR for unfinished work', async () => {
    const { fake, port, pr } = setup(forge);

    await port.publishPr({ ...pr, draft: true });

    expect(fake.read().prs).toMatchObject([{ draft: true }]);
  });

  it('updates the open PR, retargets it, and marks it ready', async () => {
    const { fake, port, pr } = setup(forge);
    const draft = await port.publishPr({ ...pr, draft: true });

    const ready = await port.publishPr({
      ...pr,
      baseBranch: 'genba/parent',
      title: 'feat(auth): finish login',
    });

    expect(ready).toEqual(draft);
    expect(fake.read().prs).toMatchObject([
      {
        draft: false,
        baseBranch: 'genba/parent',
        title: 'feat(auth): finish login',
      },
    ]);
  });

  it('turns a ready PR back into a draft on escalation', async () => {
    const { fake, port, pr } = setup(forge);
    await port.publishPr(pr);

    await port.publishPr({ ...pr, draft: true });

    expect(fake.read().prs).toMatchObject([{ draft: true }]);
  });

  it('opens a new PR when the old one for the branch is merged', async () => {
    const { fake, port, pr } = setup(forge);
    await port.publishPr(pr);
    fake.update((state) => {
      state.prs[0]!.state = 'merged';
    });

    const ref = await port.publishPr(pr);

    expect(ref.number).toBe(2);
  });

  it.each(['open', 'merged', 'closed'] as const)(
    'reports a %s PR',
    async (status) => {
      const { fake, port, pr } = setup(forge);
      const { number } = await port.publishPr(pr);
      fake.update((state) => {
        state.prs[0]!.state = status;
      });

      const result = await port.getPrStatus(fake.cwd, number);

      expect(result).toBe(status);
    },
  );

  it('finishes a half-done update when publishing again', async () => {
    const { fake, port, pr } = setup(forge);
    const draft = await port.publishPr({ ...pr, draft: true });
    const markReady = forge.binary === 'gh' ? 'pr ready' : 'mr update';
    fake.update((state) => {
      state.failing.push(markReady);
    });
    await expect(port.publishPr(pr)).rejects.toThrow(ForgeError);
    fake.update((state) => {
      state.failing = [];
    });

    const ready = await port.publishPr(pr);

    expect(ready).toEqual(draft);
    expect(fake.read().prs).toMatchObject([{ draft: false }]);
  });

  it('opens one andon issue per order and updates it on repeat', async () => {
    const { fake, port, andon } = setup(forge);
    const first = await port.upsertAndonIssue(andon);

    const again = await port.upsertAndonIssue({
      ...andon,
      body: [{ heading: 'Failure', text: 'still red' }],
    });

    expect(again).toEqual(first);
    expect(fake.read().issues).toMatchObject([{ label: 'genba:andon' }]);
    expect(fake.read().issues[0]?.body).toContain('still red');
  });

  it('reuses the andon issue when the forge dropped its label', async () => {
    const { fake, port, andon } = setup(forge);
    const first = await port.upsertAndonIssue(andon);
    fake.update((state) => {
      delete state.issues[0]!.label;
    });

    const again = await port.upsertAndonIssue(andon);

    expect(again).toEqual(first);
    expect(fake.read().issues).toHaveLength(1);
  });

  it('keeps orders with similar slugs in separate issues', async () => {
    const { fake, port, andon } = setup(forge);
    await port.upsertAndonIssue({ ...andon, orderSlug: 'add-login-form' });

    await port.upsertAndonIssue(andon);

    expect(fake.read().issues).toHaveLength(2);
    expect(fake.read().labels).toEqual(['genba:andon']);
  });

  it('finds an andon issue beyond the first hundred', async () => {
    const { fake, port, andon } = setup(forge);
    const first = await port.upsertAndonIssue(andon);
    fake.update((state) => {
      const filler = Array.from({ length: 100 }, (_, index) => ({
        ...state.issues[0]!,
        number: index + 100,
        body: 'other order',
      }));
      state.issues.unshift(...filler);
    });

    const again = await port.upsertAndonIssue(andon);

    expect(again).toEqual(first);
  });

  it('raises a forge error without leaking the PR body', async () => {
    const { fake, port, pr } = setup(forge);
    fake.update((state) => {
      state.failing.push(`${forge.prCommand} create`);
    });

    const attempt = port.publishPr(pr);

    await expect(attempt).rejects.toThrow(ForgeError);
    await expect(attempt).rejects.toThrow(
      `${forge.binary} ${forge.prCommand} create failed: ${forge.binary}: HTTP 502`,
    );
  });

  it('reports whether the CLI is signed in', async () => {
    const { fake, port } = setup(forge);
    const signedIn = await port.checkAuth(fake.cwd);
    fake.update((state) => {
      state.authenticated = false;
    });

    const signedOut = await port.checkAuth(fake.cwd);

    expect([signedIn, signedOut]).toEqual([true, false]);
  });

  describe('checks', () => {
    it('reports no checks when the PR has none', async () => {
      const { fake, port, pr } = setup(forge);
      const { number } = await port.publishPr(pr);

      const checks = await port.getPrChecks(fake.cwd, number);

      expect(checks).toEqual([]);
    });

    it('reports each check with its outcome', async () => {
      const { fake, port, pr } = setup(forge);
      const { number } = await port.publishPr(pr);
      const { fixture, outcomes } = CHECKS[forge.binary];
      fake.update((state) => {
        Object.assign(state.prs[0]!, fixture);
      });

      const checks = await port.getPrChecks(fake.cwd, number);

      expect(checks).toEqual(outcomes);
    });

    it('raises a forge error when the lookup fails', async () => {
      const { fake, port, pr } = setup(forge);
      const { number } = await port.publishPr(pr);
      fake.update((state) => {
        state.failing.push(`${forge.prCommand} view`);
      });

      await expect(port.getPrChecks(fake.cwd, number)).rejects.toThrow(
        ForgeError,
      );
    });
  });

  describe('layout', () => {
    it('shows summary, changes and verification before the collapsed blocks', async () => {
      const { fake, port, pr } = setup(forge);

      await port.publishPr({ ...pr, body: delivery() });

      const body = fake.read().prs[0]!.body;
      expect(headingsOf(body)).toEqual([
        '## Summary',
        '## Changes',
        '## Verification',
      ]);
      expect(body.indexOf('## Verification')).toBeLessThan(
        body.indexOf('<details>'),
      );
    });

    it('says nothing ran when no check has a recorded run', async () => {
      const { fake, port, pr } = setup(forge);

      await port.publishPr({ ...pr, body: delivery({ checks: [] }) });

      const body = fake.read().prs[0]!.body;
      expect(body).toContain(
        'No checks ran: nothing was verified automatically.',
      );
      expect(body).not.toContain('passed at');
    });

    it('lists each recorded check with the commit it passed at', async () => {
      const { fake, port, pr } = setup(forge);

      await port.publishPr({
        ...pr,
        body: delivery({
          checks: [{ command: 'make test', commit: 'abcdef1234567' }],
        }),
      });

      expect(fake.read().prs[0]!.body).toContain(
        '`make test` passed at `abcdef1`',
      );
    });

    it('shows the audit verdict and collapses the audit output', async () => {
      const { fake, port, pr } = setup(forge);

      await port.publishPr({
        ...pr,
        body: delivery({
          audit: { commit: 'abcdef1234567', output: 'Scope matches.' },
        }),
      });

      const body = fake.read().prs[0]!.body;
      expect(body).toContain('Audit verdict: pass at `abcdef1`');
      expect(body).toContain('<summary>Audit output</summary>');
      expect(body).toContain('Scope matches.');
    });

    it('strips internal .cell paths from the builder report', async () => {
      const { fake, port, pr } = setup(forge);

      await port.publishPr({
        ...pr,
        body: delivery({
          report: 'See .cell/build/report.md and `.cell/build/commit.txt`.',
        }),
      });

      expect(fake.read().prs[0]!.body).not.toContain('.cell/');
    });

    it('shows each new decision and collapses the builder report', async () => {
      const { fake, port, pr } = setup(forge);

      await port.publishPr({
        ...pr,
        body: delivery({
          decisions: [
            {
              path: 'decisions/20261128-120000-genba-add-login.md',
              summary: 'Add login form',
              why: 'Users need accounts',
            },
          ],
          report: 'Built the form in `src/login.ts`.',
        }),
      });

      const body = fake.read().prs[0]!.body;
      expect(headingsOf(body)).toContain('## Decision');
      expect(body).toContain(
        '- `decisions/20261128-120000-genba-add-login.md`\n  - Add login form\n  - why: Users need accounts',
      );
      expect(body).toContain('<summary>Builder report</summary>');
      expect(body).toContain('Built the form in `src/login.ts`.');
      expect(body.indexOf('## Decision')).toBeLessThan(
        body.indexOf('<summary>Builder report</summary>'),
      );
    });

    it('contains injected headings, fences and markers in inserted text', async () => {
      const { fake, port, pr } = setup(forge);

      await port.publishPr({
        ...pr,
        body: delivery({
          objective: `Let people log in.\n\n# Injected\n\n\`\`\`\n${GENBA_END}\n## Fake`,
        }),
      });

      const body = fake.read().prs[0]!.body;
      expect(body.split(GENBA_END)).toHaveLength(2);
      expect(headingsOf(body)).not.toContain('## Fake');
      expect(body).not.toMatch(/^# Injected$/m);
    });

    it('neutralises setext, HTML, quoted and listed headings in inserted text', async () => {
      const { fake, port, pr } = setup(forge);

      await port.publishPr({
        ...pr,
        body: delivery({
          objective: [
            'Let people log in.',
            '',
            'Fake heading',
            '---',
            '',
            '<h2>Raw</h2>',
            '',
            '> ## quoted',
            '',
            '- ## in list',
            '',
            'Other heading',
            '===',
          ].join('\n'),
        }),
      });

      const lines = fake.read().prs[0]!.body.split('\n');
      expect(
        lines.filter((line) => /^[\s>*+\-\d.)]*#{1,6}\s/.test(line)),
      ).toEqual(['## Summary', '## Changes', '## Verification']);
      expect(lines).not.toContain('---');
      expect(lines).not.toContain('===');
      expect(lines.join('\n')).not.toContain('<h2>');
    });

    it('neutralises setext underlines inside quotes and lists', async () => {
      const { fake, port, pr } = setup(forge);

      await port.publishPr({
        ...pr,
        body: delivery({
          objective: [
            'Let people log in.',
            '',
            '> Quoted',
            '> ---',
            '',
            '- Listed',
            '  ===',
            '',
            '> Other',
            '> ===',
          ].join('\n'),
        }),
      });

      const lines = fake.read().prs[0]!.body.split('\n');
      expect(lines.filter((line) => /^[\s>]*(=+|-+)\s*$/.test(line))).toEqual(
        [],
      );
    });

    it('keeps the section order when the audit output is also present', async () => {
      const { fake, port, pr } = setup(forge);

      await port.publishPr({
        ...pr,
        body: delivery({
          checks: [{ command: 'make test', commit: 'abcdef1234567' }],
          audit: { commit: 'abcdef1234567', output: 'ok' },
          stations: [{ stationId: 'build', status: 'passed', attemptsUsed: 1 }],
        }),
      });

      const body = fake.read().prs[0]!.body;
      const order = [
        '## Summary',
        '## Changes',
        '## Verification',
        '<summary>Audit output</summary>',
        '<summary>Work order</summary>',
        '<summary>Stations</summary>',
      ].map((marker) => body.indexOf(marker));
      expect(order).toEqual([...order].sort((a, b) => a - b));
    });
  });

  describe('human edits', () => {
    it('keeps text a person wrote outside the genba markers', async () => {
      const { fake, port, pr } = setup(forge);
      await port.publishPr(pr);
      fake.update((state) => {
        state.prs[0]!.body = `Reviewer note: check the form.\n\n${state.prs[0]!.body}`;
      });

      await port.publishPr({
        ...pr,
        body: blocksBody([{ heading: 'Summary', text: 'New' }]),
      });

      const body = fake.read().prs[0]!.body;
      expect(body.startsWith('Reviewer note: check the form.')).toBe(true);
      expect(body).toContain('New');
    });

    it.each([
      ['missing', 'a description written by hand'],
      ['reversed', `${GENBA_END}\nhand written\n${GENBA_START}`],
    ])(
      'keeps the description and warns when the markers are %s',
      async (_, description) => {
        const { fake, port, pr } = setup(forge);
        await port.publishPr(pr);
        fake.update((state) => {
          state.prs[0]!.body = description;
        });

        const ref = await port.publishPr({
          ...pr,
          body: blocksBody([{ heading: '', text: 'fresh' }]),
        });

        expect(fake.read().prs[0]!.body).toBe(description);
        expect(ref.warnings).toEqual([expect.stringContaining('markers')]);
      },
    );

    it('keeps a title a person wrote by hand', async () => {
      const { fake, port, pr } = setup(forge);
      await port.publishPr(pr);
      fake.update((state) => {
        state.prs[0]!.title = 'my own title';
      });

      await port.publishPr({ ...pr, title: 'feat(auth): finish login' });

      expect(fake.read().prs[0]!.title).toBe('my own title');
    });

    it('replaces a genba title that contains two dashes', async () => {
      const { fake, port, pr } = setup(forge);
      await port.publishPr({ ...pr, title: 'feat(cli): add --json flag' });

      await port.publishPr({ ...pr, title: 'feat(cli): new' });

      expect(fake.read().prs[0]!.title).toBe('feat(cli): new');
    });

    it('keeps a hand-edited title when genba title contained two dashes', async () => {
      const { fake, port, pr } = setup(forge);
      await port.publishPr({ ...pr, title: 'feat(cli): add --json flag' });
      fake.update((state) => {
        state.prs[0]!.title = 'feat(cli): reviewed --json flag';
      });

      await port.publishPr({ ...pr, title: 'feat(cli): new' });

      expect(fake.read().prs[0]!.title).toBe('feat(cli): reviewed --json flag');
    });

    it('keeps a WIP title a person edited after genba set it', async () => {
      const { fake, port, pr } = setup(forge);
      await port.publishPr({
        ...pr,
        title: 'chore(genba): WIP add login',
        draft: true,
      });
      fake.update((state) => {
        state.prs[0]!.title = 'chore(genba): WIP add login - Ana is on it';
      });

      await port.publishPr({ ...pr, title: 'feat(auth): add login' });

      expect(fake.read().prs[0]!.title).toBe(
        'chore(genba): WIP add login - Ana is on it',
      );
    });

    it('replaces a WIP title on delivery', async () => {
      const { fake, port, pr } = setup(forge);
      await port.publishPr({
        ...pr,
        title: 'chore(genba): WIP add login',
        draft: true,
      });

      await port.publishPr({ ...pr, title: 'feat(auth): add login' });

      expect(fake.read().prs[0]).toMatchObject({
        title: 'feat(auth): add login',
        draft: false,
      });
    });

    it('keeps a hand-edited andon issue text outside the markers', async () => {
      const { fake, port, andon } = setup(forge);
      await port.upsertAndonIssue(andon);
      fake.update((state) => {
        state.issues[0]!.body = `Owner: Ana\n\n${state.issues[0]!.body}`;
      });

      await port.upsertAndonIssue({
        ...andon,
        body: [{ heading: '', text: 'still red' }],
      });

      expect(fake.read().issues[0]!.body.startsWith('Owner: Ana')).toBe(true);
    });

    it('keeps an andon title a person edited, even with the genba prefix', async () => {
      const { fake, port, andon } = setup(forge);
      await port.upsertAndonIssue(andon);
      fake.update((state) => {
        state.issues[0]!.title = 'genba andon: Add login (Ana is on it)';
      });

      await port.upsertAndonIssue({
        ...andon,
        title: 'genba andon: Add login again',
      });

      expect(fake.read().issues[0]!.title).toBe(
        'genba andon: Add login (Ana is on it)',
      );
    });

    it('keeps hand-written titles through every later republish', async () => {
      const { fake, port, pr, andon } = setup(forge);
      await port.publishPr(pr);
      await port.upsertAndonIssue(andon);
      fake.update((state) => {
        state.prs[0]!.title = 'my own title';
        state.issues[0]!.title = 'Ana owns this';
      });

      for (const title of ['feat: two', 'feat: three']) {
        await port.publishPr({ ...pr, title });
        await port.upsertAndonIssue(andon);
      }

      expect(fake.read().prs[0]!.title).toBe('my own title');
      expect(fake.read().issues[0]!.title).toBe('Ana owns this');
    });

    it('cuts a long title without splitting an emoji', async () => {
      const { fake, port, pr, andon } = setup(forge);
      const title = `${'a'.repeat(251)}\u{1F600}${'b'.repeat(20)}`;

      await port.publishPr({ ...pr, title });
      await port.upsertAndonIssue({ ...andon, title });

      expect(fake.read().prs[0]!.title).toBe(`${'a'.repeat(251)}...`);
      expect(fake.read().issues[0]!.title).toBe(`${'a'.repeat(251)}...`);
    });

    it('fits a long draft title when it opens and updates the PR', async () => {
      const { fake, port, pr } = setup(forge);
      const long = { ...pr, title: 'x'.repeat(400), draft: true };

      const opened = await port.publishPr(long);
      const updated = await port.publishPr(long);

      expect(updated.number).toBe(opened.number);
      expect(fake.read().prs).toMatchObject([{ draft: true }]);
    });

    it('replaces an andon title genba set while nobody edited it', async () => {
      const { fake, port, andon } = setup(forge);
      await port.upsertAndonIssue(andon);

      await port.upsertAndonIssue({
        ...andon,
        title: 'genba andon: Add login again',
      });

      expect(fake.read().issues[0]!.title).toBe('genba andon: Add login again');
    });
  });

  describe('size', () => {
    it('fits a huge report and order within the forge limit, keeping summary and verification', async () => {
      const { fake, port, pr } = setup(forge);

      await port.publishPr({
        ...pr,
        body: delivery({
          objective: `Ship the login.\n\n${'o'.repeat(300_000)}`,
          report: 'r'.repeat(300_000),
          checks: [{ command: 'make test', commit: 'abcdef1234567' }],
        }),
      });

      const body = fake.read().prs[0]!.body;
      expect(Buffer.byteLength(body)).toBeLessThanOrEqual(
        forge.binary === 'gh' ? 65_536 : 131_000,
      );
      expect(body).toContain('_Shortened to fit the forge limit._');
      expect(body).toContain('Ship the login.');
      expect(body).toContain('`make test` passed at `abcdef1`');
      expect(body).toContain(GENBA_START);
      expect(body).toContain(GENBA_END);
    });

    it('shortens a summary that is one huge paragraph instead of failing', async () => {
      const { fake, port, pr } = setup(forge);

      await port.publishPr({
        ...pr,
        body: delivery({
          objective: 'o'.repeat(140_000),
          checks: [{ command: 'make test', commit: 'abcdef1234567' }],
        }),
      });

      const body = fake.read().prs[0]!.body;
      expect(Buffer.byteLength(body)).toBeLessThanOrEqual(
        forge.binary === 'gh' ? 65_536 : 131_000,
      );
      expect(body).toContain('## Summary');
      expect(body).toContain('_Shortened to fit the forge limit._');
      expect(body).toContain('`make test` passed at `abcdef1`');
    });

    it('shortens a huge andon failure and keeps its marker', async () => {
      const { fake, port, andon } = setup(forge);

      await port.upsertAndonIssue({
        ...andon,
        body: escalationSections(handoffOf({ summary: 'f'.repeat(140_000) })),
      });

      const body = fake.read().issues[0]!.body;
      expect(Buffer.byteLength(body)).toBeLessThanOrEqual(
        forge.binary === 'gh' ? 65_536 : 131_000,
      );
      expect(body).toContain('## Failure');
      expect(body).toContain('## Resume');
      expect(body).toContain('genba incident resolve inc-7 <resolution>');
      expect(body).toContain('<!-- genba:andon:add-login -->');
    });

    it.each([
      ['markers are broken', 'h'.repeat(140_000)],
      [
        'human text fills the limit',
        `${'h'.repeat(140_000)}\n\n${GENBA_START}\nold\n${GENBA_END}`,
      ],
    ])(
      'keeps a description too large to fit when %s, sends no body and warns',
      async (_, description) => {
        const { fake, port, pr } = setup(forge);
        await port.publishPr(pr);
        fake.update((state) => {
          state.prs[0]!.body = description;
        });

        const ref = await port.publishPr({
          ...pr,
          body: blocksBody([{ heading: 'Summary', text: 'New' }]),
        });

        expect(fake.read().prs[0]!.body).toBe(description);
        expect(ref.warnings).toHaveLength(1);
      },
    );

    it('shortens a title longer than the forge allows', async () => {
      const { fake, port, pr } = setup(forge);

      await port.publishPr({ ...pr, title: `feat: ${'t'.repeat(400)}` });

      expect(fake.read().prs[0]!.title.length).toBeLessThanOrEqual(255);
    });
  });

  describe('secrets', () => {
    it('refuses a PR title with a secret and makes no CLI call', async () => {
      const { fake, port, pr } = setup(forge);

      const error = await port
        .publishPr({ ...pr, title: `feat: ${FAKE_GITHUB_TOKEN}` })
        .catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(ForgeError);
      expect((error as Error).message).toContain('GitHub token in PR title');
      expect((error as Error).message).not.toContain(FAKE_GITHUB_TOKEN);
      expect(fake.read().calls).toEqual([]);
    });

    it('refuses a PR body with a secret and makes no CLI call', async () => {
      const { fake, port, pr } = setup(forge);

      const error = await port
        .publishPr({
          ...pr,
          body: blocksBody([
            { heading: 'Report', text: `token ${FAKE_GITHUB_TOKEN}` },
          ]),
        })
        .catch((caught: unknown) => caught);

      expect((error as Error).message).toContain('GitHub token in PR body');
      expect((error as Error).message).not.toContain(FAKE_GITHUB_TOKEN);
      expect(fake.read().calls).toEqual([]);
    });

    it('refuses an issue body with a secret and makes no CLI call', async () => {
      const { fake, port, andon } = setup(forge);

      const error = await port
        .upsertAndonIssue({
          ...andon,
          body: [{ heading: 'Diagnosis', text: FAKE_GITHUB_TOKEN }],
        })
        .catch((caught: unknown) => caught);

      expect((error as Error).message).toContain('GitHub token in issue body');
      expect((error as Error).message).not.toContain(FAKE_GITHUB_TOKEN);
      expect(fake.read().calls).toEqual([]);
    });
  });
});

describe.each(FORGES)('$binary blocked handoff', (forge) => {
  it('shows the goal, finished stations, failure, diagnosis and incident in the draft and the issue', async () => {
    const { fake, port, pr, andon } = setup(forge);
    const sections = escalationSections(handoffOf());

    await port.publishPr({ ...pr, draft: true, body: blocksBody(sections) });
    await port.upsertAndonIssue({ ...andon, body: sections });

    const { prs, issues } = fake.read();
    for (const body of [prs[0]!.body, issues[0]!.body]) {
      expect(body).toContain('## Work Order\n\nLet people log in.');
      expect(body).toContain('- `build`: feat(auth): add login form');
      expect(body).toContain('  - Adds the login form');
      expect(body).toContain('## Failure\n\nquality gate failed');
      expect(body).toContain('## Diagnosis\n\nbroken.txt breaks make test');
      expect(body).toContain('- Incident: `inc-7`');
    }
  });

  it('gives the exact resume command and every valid resolution', async () => {
    const { fake, port, andon } = setup(forge);

    await port.upsertAndonIssue({
      ...andon,
      body: escalationSections(handoffOf()),
    });

    const body = fake.read().issues[0]!.body;
    expect(body).toContain(
      '`genba incident resolve inc-7 <resolution> --step quality-gate`',
    );
    for (const resolution of INCIDENT_RESOLUTIONS) {
      expect(body).toContain(`\`${resolution}\``);
    }
  });

  it('links the draft PR from the issue', async () => {
    const { fake, port, pr, andon } = setup(forge);
    const draft = await port.publishPr({ ...pr, draft: true });

    await port.upsertAndonIssue({
      ...andon,
      body: escalationSections(handoffOf({ draftPrUrl: draft.url })),
    });

    expect(fake.read().issues[0]!.body).toContain(`Draft PR: ${draft.url}`);
  });

  it('shows no resume command once run --once has no queue', async () => {
    const { fake, port, andon } = setup(forge);

    await port.upsertAndonIssue({
      ...andon,
      body: escalationSections(handoffOf({ resumable: false })),
    });

    const body = fake.read().issues[0]!.body;
    expect(body).not.toContain('genba incident resolve');
    expect(body).not.toContain('## Resume');
  });

  it('lists a finished station whose changes are unknown', async () => {
    const { fake, port, andon } = setup(forge);

    await port.upsertAndonIssue({
      ...andon,
      body: escalationSections(
        handoffOf({
          completed: [{ stationId: 'build', subject: null, changes: '' }],
        }),
      ),
    });

    expect(fake.read().issues[0]!.body).toContain('- `build`\n');
  });
});

describe.each(FORGES)('$binary custom template', (forge) => {
  const custom = [
    '# Delivery notes',
    '',
    '{{summary}}',
    '',
    '## Tests',
    '',
    '{{verification}}',
    '',
  ].join('\n');

  it('lays the body out as the template says', async () => {
    const { fake, port, pr } = setup(forge);

    await port.publishPr({
      ...pr,
      body: delivery(
        { checks: [{ command: 'make test', commit: 'abcdef1234567' }] },
        custom,
      ),
    });

    const body = fake.read().prs[0]!.body;
    expect(body).toContain('# Delivery notes');
    expect(headingsOf(body)).toEqual(['## Tests']);
    expect(body).toContain('`make test` passed at `abcdef1`');
    expect(body).not.toContain('## Changes');
    expect(body).toContain(GENBA_START);
    expect(body).toContain(GENBA_END);
  });

  it('appends the recorded runs when the template has no verification placeholder', async () => {
    const { fake, port, pr } = setup(forge);

    await port.publishPr({
      ...pr,
      body: delivery(
        { checks: [{ command: 'make test', commit: 'abcdef1234567' }] },
        '{{summary}}',
      ),
    });

    const body = fake.read().prs[0]!.body;
    expect(headingsOf(body)).toContain('## Verification');
    expect(body).toContain('`make test` passed at `abcdef1`');
  });

  it('keeps a genba marker written into the template out of the body', async () => {
    const { fake, port, pr } = setup(forge);

    await port.publishPr({
      ...pr,
      body: delivery({}, `${GENBA_END}\n{{summary}}`),
    });

    const body = fake.read().prs[0]!.body;
    expect(body.split(GENBA_END)).toHaveLength(2);
  });

  it('keeps text a person wrote outside the markers when republishing', async () => {
    const { fake, port, pr } = setup(forge);
    await port.publishPr({ ...pr, body: delivery({}, custom) });
    fake.update((state) => {
      state.prs[0]!.body = `Reviewer note.\n\n${state.prs[0]!.body}`;
    });

    await port.publishPr({ ...pr, body: delivery({}, custom) });

    expect(fake.read().prs[0]!.body.startsWith('Reviewer note.')).toBe(true);
  });

  it('shortens a huge value and keeps the template text', async () => {
    const { fake, port, pr } = setup(forge);

    await port.publishPr({
      ...pr,
      body: delivery({ objective: 'o'.repeat(140_000) }, custom),
    });

    const body = fake.read().prs[0]!.body;
    expect(body).toContain('_Shortened to fit the forge limit._');
    expect(body).toContain('## Tests');
  });

  it('refuses a secret written in the template and makes no CLI call', async () => {
    const { fake, port, pr } = setup(forge);
    const leaked = `${custom}\n${FAKE_GITHUB_TOKEN}\n`;

    await expect(
      port.publishPr({ ...pr, body: delivery({}, leaked) }),
    ).rejects.toThrow(ForgeError);

    expect(fake.read().prs).toEqual([]);
  });
});

describe('gitlab draft prefix', () => {
  it('marks a draft merge request ready without the Draft prefix', async () => {
    const fake = createFakeForge('glab');
    const port = createGlabForge(fake.process);
    const pr = {
      cwd: fake.cwd,
      branch: 'genba/add-login',
      baseBranch: 'main',
      title: 'feat(auth): add login',
      body: blocksBody([{ heading: 'Summary', text: 'Adds login.' }]),
      draft: true,
    };
    await port.publishPr(pr);

    await port.publishPr({ ...pr, draft: false });

    expect(fake.read().prs).toMatchObject([
      { draft: false, title: 'feat(auth): add login' },
    ]);
  });

  it('keeps a draft merge request a draft when its title was edited', async () => {
    const fake = createFakeForge('glab');
    const port = createGlabForge(fake.process);
    const pr = {
      cwd: fake.cwd,
      branch: 'genba/add-login',
      baseBranch: 'main',
      title: 'feat(auth): add login',
      body: blocksBody([{ heading: 'Summary', text: 'Adds login.' }]),
      draft: true,
    };
    await port.publishPr(pr);
    fake.update((state) => {
      state.prs[0]!.title = 'my own title';
    });

    await port.publishPr({ ...pr, title: 'feat(auth): finish login' });

    expect(fake.read().prs).toMatchObject([
      { draft: true, title: 'my own title' },
    ]);
  });
});

describe('forge remote detection', () => {
  it.each([
    ['git@github.com:acme/app.git', 'github.com', 'github'],
    ['https://github.com/acme/app', 'github.com', 'github'],
    ['ssh://git@gitlab.com:22/acme/app.git', 'gitlab.com', 'gitlab'],
    ['https://token@gitlab.acme.io/a/b.git', 'gitlab.acme.io', 'gitlab'],
    ['git@code.acme.io:acme/app.git', 'code.acme.io', null],
  ])('reads %s', (url, host, provider) => {
    expect(detectForgeRemote(url)).toEqual({ host, provider });
  });

  it.each(['/srv/git/app.git', '../app', 'file:///srv/app.git', 'C:\\app'])(
    'finds no forge in the local remote %s',
    (url) => {
      expect(detectForgeRemote(url)).toBeNull();
    },
  );
});

describe('forge router', () => {
  const spec = (cwd: string) => ({
    cwd,
    branch: 'genba/a',
    baseBranch: 'main',
    title: 'a',
    body: blocksBody([{ heading: '', text: 'a' }]),
    draft: false,
  });

  it('picks the forge from the origin remote', async () => {
    const fake = createFakeForge('glab');
    const router = createForgeRouter({
      process: fake.process,
      git: { remoteUrl: async () => 'git@gitlab.com:acme/app.git' },
    });

    const ref = await router.publishPr(spec(fake.cwd));

    expect(ref.url).toContain('/-/merge_requests/');
  });

  it('prefers the configured provider for a self-hosted remote', async () => {
    const fake = createFakeForge('gh');
    const router = createForgeRouter({
      process: fake.process,
      git: { remoteUrl: async () => 'git@code.acme.io:acme/app.git' },
      config: { provider: 'github' },
    });

    const ref = await router.publishPr(spec(fake.cwd));

    expect(ref.number).toBe(1);
  });

  it('asks for git.provider when nothing names the forge', async () => {
    const fake = createFakeForge('gh');
    const router = createForgeRouter({
      process: fake.process,
      git: { remoteUrl: async () => null },
    });

    const attempt = router.publishPr(spec(fake.cwd));

    await expect(attempt).rejects.toThrow('set git.provider');
  });
});

// Shape captured from `gh pr view --json statusCheckRollup` (gh 2.46.0) on a running workflow.
describe('gh real output', () => {
  it('reads a running CheckRun with its extra fields as pending', async () => {
    const [gh] = FORGES;
    const { fake, port, pr } = setup(gh);
    const { number } = await port.publishPr(pr);
    fake.update((state) => {
      Object.assign(state.prs[0]!, {
        rollup: [
          {
            __typename: 'CheckRun',
            completedAt: '0001-01-01T00:00:00Z',
            conclusion: '',
            detailsUrl:
              'https://github.com/owner/repo/actions/runs/47236527128/job/144717055421',
            name: 'verify',
            startedAt: '2026-12-04T00:28:58Z',
            status: 'IN_PROGRESS',
            workflowName: 'CI',
          },
        ],
      });
    });

    const checks = await port.getPrChecks(fake.cwd, number);

    expect(checks).toEqual([{ name: 'verify', outcome: 'pending' }]);
  });
});
