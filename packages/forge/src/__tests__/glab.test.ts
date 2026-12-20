import { describe, expect, it } from 'vitest';
import { createGlabClient } from '../glab.ts';
import { ForgeError } from '../types.ts';
import type { PublishPrSpec, UpsertIssueSpec } from '../types.ts';
import { argValue, failed, ok, scriptedProcess } from './support/fakes.ts';
import type { Call } from './support/fakes.ts';

const MR_URL = 'https://gitlab.com/acme/repo/-/merge_requests/3';
const ISSUE_URL = 'https://gitlab.com/acme/repo/-/issues/9';
const MANAGED_ISSUE = [
  '<!-- forge:start -->',
  '<!-- forge:title: Old%20title -->',
  'Old reason',
  '',
  '<!-- forge:issue:order-1 -->',
  '<!-- forge:end -->',
].join('\n');

type Reply = ReturnType<typeof ok> | ((call: Call) => ReturnType<typeof ok>);

const json = (value: unknown) => ok(JSON.stringify(value));

const openMr = (overrides: Record<string, unknown> = {}) => ({
  iid: 3,
  web_url: MR_URL,
  draft: false,
  title: 'feat(a): add a',
  description: null,
  ...overrides,
});

const repliesFor = (replies: Record<string, Reply>) => (call: Call) => {
  const reply =
    replies[`${call.args[0]} ${call.args[1]}`] ?? replies[call.args[0] ?? ''];
  if (reply === undefined) {
    throw new Error(`no scripted reply for glab ${call.args.join(' ')}`);
  }
  return typeof reply === 'function' ? reply(call) : reply;
};

const spec = (overrides: Partial<PublishPrSpec> = {}): PublishPrSpec => ({
  cwd: '/work/a',
  branch: 'feature/a',
  baseBranch: 'main',
  title: 'feat(a): add a',
  body: 'Summary',
  draft: false,
  ...overrides,
});

const issue = (overrides: Partial<UpsertIssueSpec> = {}): UpsertIssueSpec => ({
  cwd: '/work/a',
  key: 'order-1',
  title: 'Needs a human',
  body: 'Reason',
  ...overrides,
});

const callOf = (calls: Call[], command: string): Call => {
  const found = calls.find(
    (call) => call.args.slice(0, 2).join(' ') === command,
  );
  if (found === undefined) throw new Error(`no call to glab ${command}`);
  return found;
};

describe('glab client', () => {
  describe('publishPr', () => {
    it('opens a merge request when the branch has none', async () => {
      const { port, calls } = scriptedProcess(
        repliesFor({ 'mr list': json([]), 'mr create': ok(`${MR_URL}\n`) }),
      );

      const result = await createGlabClient(port).publishPr(spec());

      expect(result).toEqual({ url: MR_URL, number: 3, warnings: [] });
      const create = callOf(calls, 'mr create');
      expect(argValue(create.args, '--source-branch')).toBe('feature/a');
      expect(argValue(create.args, '--target-branch')).toBe('main');
      expect(argValue(create.args, '--description')).toContain('Summary');
      expect(create.args).toContain('--yes');
      expect(create.args).not.toContain('--draft');
    });

    it('opens a draft merge request when asked', async () => {
      const { port, calls } = scriptedProcess(
        repliesFor({ 'mr list': json([]), 'mr create': ok(`${MR_URL}\n`) }),
      );

      await createGlabClient(port).publishPr(spec({ draft: true }));

      expect(callOf(calls, 'mr create').args).toContain('--draft');
    });

    it('updates the open merge request and keeps the text a person wrote around the markers', async () => {
      const existing = [
        'Reviewer notes',
        '<!-- forge:start -->',
        'old generated text',
        '<!-- forge:end -->',
        'Trailing words',
      ].join('\n');
      const { port, calls } = scriptedProcess(
        repliesFor({
          'mr list': json([openMr({ description: existing })]),
          'mr update': ok(),
        }),
      );

      const result = await createGlabClient(port).publishPr(spec());

      const body = argValue(callOf(calls, 'mr update').args, '--description')!;
      expect(body).toContain('Reviewer notes');
      expect(body).toContain('Trailing words');
      expect(body).toContain('Summary');
      expect(body).not.toContain('old generated text');
      expect(result).toEqual({ url: MR_URL, number: 3, warnings: [] });
    });

    it('leaves the description alone and warns when the managed markers are broken', async () => {
      const { port, calls } = scriptedProcess(
        repliesFor({
          'mr list': json([
            openMr({ description: '<!-- forge:end -->\nnotes' }),
          ]),
          'mr update': ok(),
        }),
      );

      const result = await createGlabClient(port).publishPr(spec());

      expect(callOf(calls, 'mr update').args).not.toContain('--description');
      expect(result.warnings).toHaveLength(1);
    });

    it('marks a draft merge request ready and strips the Draft prefix from its title', async () => {
      const { port, calls } = scriptedProcess(
        repliesFor({
          'mr list': json([
            openMr({ draft: true, title: 'Draft: feat(a): add a' }),
          ]),
          'mr update': ok(),
        }),
      );

      await createGlabClient(port).publishPr(spec({ draft: false }));

      const update = callOf(calls, 'mr update');
      expect(update.args).toContain('--ready');
      expect(argValue(update.args, '--title')).toBe('feat(a): add a');
    });

    it('keeps a title a person edited on the forge, Draft prefix included', async () => {
      const { port, calls } = scriptedProcess(
        repliesFor({
          'mr list': json([
            openMr({ draft: true, title: 'Draft: Human wording' }),
          ]),
          'mr update': ok(),
        }),
      );

      await createGlabClient(port).publishPr(
        spec({ draft: true, wipTitle: /^chore\(bot\): WIP / }),
      );

      expect(argValue(callOf(calls, 'mr update').args, '--title')).toBe(
        'Draft: Human wording',
      );
    });

    it('shows the Draft prefix on the title of a draft merge request', async () => {
      const { port, calls } = scriptedProcess(
        repliesFor({ 'mr list': json([openMr()]), 'mr update': ok() }),
      );

      await createGlabClient(port).publishPr(spec({ draft: true }));

      const update = callOf(calls, 'mr update');
      expect(update.args).toContain('--draft');
      expect(argValue(update.args, '--title')).toBe('Draft: feat(a): add a');
    });

    it('replaces a draft title the caller wrote earlier', async () => {
      const { port, calls } = scriptedProcess(
        repliesFor({
          'mr list': json([
            openMr({ draft: true, title: 'Draft: chore(bot): WIP old' }),
          ]),
          'mr update': ok(),
        }),
      );

      await createGlabClient(port).publishPr(
        spec({ draft: true, wipTitle: /^chore\(bot\): WIP / }),
      );

      expect(argValue(callOf(calls, 'mr update').args, '--title')).toBe(
        'Draft: feat(a): add a',
      );
    });

    it('names only the subcommand when the CLI fails, never the body', async () => {
      const { port } = scriptedProcess(
        repliesFor({ 'mr list': json([]), 'mr create': failed('boom') }),
      );

      const error = await createGlabClient(port)
        .publishPr(spec({ body: 'SECRET-BODY-TEXT' }))
        .then(
          () => new Error('publish did not fail'),
          (caught: Error) => caught,
        );

      expect(error.message).toBe('glab mr create failed: boom');
    });

    it('creates and applies optional labels and warns on failure', async () => {
      const { port, calls } = scriptedProcess(
        repliesFor({
          'mr list': json([]),
          'mr create': ok(`${MR_URL}\n`),
          'label create': ok(),
          'mr update': failed('HTTP 403'),
        }),
      );

      const result = await createGlabClient(port).publishPr(
        spec({
          labels: [{ name: 'genba:rebase', color: '1D76DB' }],
        }),
      );

      expect(result.url).toBe(MR_URL);
      expect(result.warnings).toHaveLength(1);
      expect(result.warnings[0]).toContain('labels not updated');
      const labelCreate = calls.find(
        (call) => call.args.slice(0, 2).join(' ') === 'label create',
      )!;
      expect(labelCreate.args).toContain('genba:rebase');
    });

    it('omits title from mr update when preserveTitle is set and draft state is unchanged', async () => {
      const { port, calls } = scriptedProcess(
        repliesFor({
          'mr list': json([openMr({ draft: true, title: 'Draft: original' })]),
          'mr update': ok(),
        }),
      );

      await createGlabClient(port).publishPr(
        spec({
          draft: true,
          title: 'Rebase PR #3 (feature/a onto main)',
          preserveTitle: true,
        }),
      );

      expect(callOf(calls, 'mr update').args).not.toContain('--title');
    });
  });

  describe('upsertIssue', () => {
    it('creates an issue with its label when no open issue carries the key', async () => {
      const { port, calls } = scriptedProcess(
        repliesFor({
          'issue list': json([]),
          'label create': ok(),
          'issue create': ok(`${ISSUE_URL}\n`),
        }),
      );

      const result = await createGlabClient(port).upsertIssue(
        issue({ labels: [{ name: 'triage', color: 'D93F0B' }] }),
      );

      expect(result).toEqual({ url: ISSUE_URL, number: 9, warnings: [] });
      const create = callOf(calls, 'issue create');
      expect(create.args).toContain('triage');
      expect(argValue(create.args, '--title')).toBe('Needs a human');
    });

    it('creates the issue even when a label cannot be created', async () => {
      const { port } = scriptedProcess(
        repliesFor({
          'issue list': json([]),
          'label create': failed('label already exists'),
          'issue create': ok(`${ISSUE_URL}\n`),
        }),
      );

      const result = await createGlabClient(port).upsertIssue(
        issue({ labels: [{ name: 'triage', color: 'D93F0B' }] }),
      );

      expect(result).toEqual({ url: ISSUE_URL, number: 9, warnings: [] });
    });

    it('updates the issue found by its key', async () => {
      const existing = {
        iid: 9,
        web_url: ISSUE_URL,
        title: 'Old title',
        description: MANAGED_ISSUE,
      };
      const { port, calls } = scriptedProcess(
        repliesFor({ 'issue list': json([existing]), 'issue update': ok() }),
      );

      const result = await createGlabClient(port).upsertIssue(
        issue({ title: 'New title' }),
      );

      expect(result).toEqual({ url: ISSUE_URL, number: 9, warnings: [] });
      const update = callOf(calls, 'issue update');
      expect(update.args).toContain('9');
      expect(argValue(update.args, '--title')).toBe('New title');
    });

    it('finds the issue on a later page of the listing', async () => {
      const page = (iids: number[], matching: boolean) =>
        iids.map((iid) => ({
          iid,
          web_url: `https://gitlab.com/acme/repo/-/issues/${iid}`,
          title: 'other',
          description: matching ? '<!-- forge:issue:order-1 -->' : null,
        }));
      const firstPage = Array.from({ length: 100 }, (_, index) => index + 1);
      const { port } = scriptedProcess(
        repliesFor({
          'issue list': (call) =>
            json(
              argValue(call.args, '--page') === '1'
                ? page(firstPage, false)
                : page([42], true),
            ),
          'issue update': ok(),
        }),
      );

      const result = await createGlabClient(port).upsertIssue(issue());

      expect(result.number).toBe(42);
    });

    it('keeps the issue and warns when GitLab refuses the update', async () => {
      const existing = {
        iid: 9,
        web_url: ISSUE_URL,
        title: 'Old',
        description: MANAGED_ISSUE,
      };
      const { port } = scriptedProcess(
        repliesFor({
          'issue list': json([existing]),
          'issue update': failed('403 Forbidden'),
        }),
      );

      const result = await createGlabClient(port).upsertIssue(issue());

      expect(result.number).toBe(9);
      expect(result.warnings[0]).toContain('issue not updated');
    });
  });

  describe('status and checks', () => {
    it.each([
      ['opened', 'open'],
      ['locked', 'open'],
      ['merged', 'merged'],
      ['closed', 'closed'],
    ] as const)('maps a %s merge request to %s', async (state, outcome) => {
      const { port } = scriptedProcess(
        repliesFor({ 'mr view': json({ state }) }),
      );

      expect(await createGlabClient(port).getPrStatus('/work/a', 3)).toBe(
        outcome,
      );
    });

    it.each([
      [false, 'mergeable', 'opened', 'mergeable', 'open'],
      [true, 'conflict', 'opened', 'conflicting', 'open'],
      [false, 'checking', 'locked', 'unknown', 'open'],
      [false, 'unchecked', 'merged', 'unknown', 'merged'],
    ] as const)(
      'maps mr info (conflicts=%s, status=%s, state=%s)',
      async (
        has_conflicts,
        detailed_merge_status,
        glabState,
        mergeable,
        state,
      ) => {
        const { port, calls } = scriptedProcess(
          repliesFor({
            'mr view': json({
              web_url: MR_URL,
              state: glabState,
              source_branch: 'feat/x',
              target_branch: 'main',
              sha: 'def5678',
              has_conflicts,
              detailed_merge_status,
            }),
          }),
        );

        const info = await createGlabClient(port).getPrInfo('/work/a', 3);

        expect(info).toEqual({
          number: 3,
          url: MR_URL,
          state,
          headBranch: 'feat/x',
          baseBranch: 'main',
          headSha: 'def5678',
          mergeable,
        });
        expect(calls[0]!.args).toEqual(['mr', 'view', '3', '--output', 'json']);
      },
    );

    it('maps pipeline jobs to checks, leaving out skipped and superseded attempts', async () => {
      const jobs = [
        { name: 'build', status: 'success' },
        { name: 'test', status: 'failed' },
        { name: 'lint', status: 'running' },
        { name: 'docs', status: 'skipped' },
        { name: 'flaky', status: 'failed', retried: true },
        { name: 'deploy', status: 'canceled' },
      ];
      const { port } = scriptedProcess(
        repliesFor({
          'mr view': json({ head_pipeline: { id: 55 } }),
          api: json(jobs),
        }),
      );

      expect(await createGlabClient(port).getPrChecks('/work/a', 3)).toEqual([
        { name: 'build', outcome: 'passing' },
        { name: 'test', outcome: 'failing' },
        { name: 'lint', outcome: 'pending' },
        { name: 'deploy', outcome: 'failing' },
      ]);
    });

    it('reports no checks when the merge request has no pipeline', async () => {
      const { port } = scriptedProcess(
        repliesFor({ 'mr view': json({ head_pipeline: null }) }),
      );

      expect(await createGlabClient(port).getPrChecks('/work/a', 3)).toEqual(
        [],
      );
    });
  });

  describe('checkAuth', () => {
    it('reports authenticated when glab accepts the login', async () => {
      const { port } = scriptedProcess(repliesFor({ auth: ok() }));

      expect(await createGlabClient(port).checkAuth('/work/a')).toBe(true);
    });

    it('reports unauthenticated when glab refuses the login', async () => {
      const { port } = scriptedProcess(
        repliesFor({ auth: failed('not logged in') }),
      );

      expect(await createGlabClient(port).checkAuth('/work/a')).toBe(false);
    });

    it('checks the configured host when one is given', async () => {
      const { port, calls } = scriptedProcess(repliesFor({ auth: ok() }));

      await createGlabClient(port, { host: 'gitlab.acme.test' }).checkAuth(
        '/work/a',
      );

      expect(calls[0]!.args).toEqual([
        'auth',
        'status',
        '--hostname',
        'gitlab.acme.test',
      ]);
    });
  });

  it('rejects listing output it cannot read as a ForgeError', async () => {
    const { port } = scriptedProcess(repliesFor({ 'mr list': ok('{') }));

    await expect(
      createGlabClient(port).publishPr(spec()),
    ).rejects.toBeInstanceOf(ForgeError);
  });

  it('scrubs CLI error text with the configured redactor', async () => {
    const { port } = scriptedProcess(
      repliesFor({
        'mr list': json([]),
        'mr create': failed('token abc leaked'),
      }),
    );

    const error = await createGlabClient(port, {
      redact: (text) => text.replace('abc', '[redacted]'),
    })
      .publishPr(spec())
      .then(
        () => new Error('publish did not fail'),
        (caught: Error) => caught,
      );

    expect(error.message).toContain('token [redacted] leaked');
  });
});
