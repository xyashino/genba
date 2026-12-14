import { describe, expect, it } from 'vitest';
import { createNodeFs } from '@repo/host/fs/node-fs';
import { createForge } from '../client.ts';
import { ForgeError } from '../types.ts';
import type {
  ForgeClient,
  ForgeConfig,
  PublishPrSpec,
  UpsertIssueSpec,
} from '../types.ts';
import { failed, ok, scriptedProcess } from './support/fakes.ts';
import type { Call } from './support/fakes.ts';

const OPERATIONS: (keyof ForgeClient)[] = [
  'currentBranch',
  'isClean',
  'status',
  'headSha',
  'hasCommit',
  'remoteUrl',
  'hasRemoteBranch',
  'hasAuthorIdentity',
  'worktreeAdd',
  'worktreeAttach',
  'worktreeRemove',
  'deleteBranch',
  'excludeLocally',
  'commit',
  'commitAll',
  'removeTracked',
  'push',
  'resetHard',
  'discardChanges',
  'baseRef',
  'mergeBase',
  'mergeBaseOf',
  'patchBetween',
  'statBetween',
  'changedPaths',
  'addedPaths',
  'diffSince',
  'commitCountSince',
  'commitsSince',
  'branchHead',
  'publishPr',
  'upsertIssue',
  'getPrStatus',
  'getPrChecks',
  'checkAuth',
];

const PR_URL = 'https://github.com/acme/repo/pull/7';
const MR_URL = 'https://gitlab.com/acme/repo/-/merge_requests/3';
const ISSUE_URL = 'https://gitlab.com/acme/repo/-/issues/9';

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
  title: 'Diagnosis: order-1',
  body: 'Diagnosis text',
  ...overrides,
});

const gitReplies = (remote: string | null) => (call: Call) => {
  if (call.args[0] !== 'remote') return ok('main\n');
  return remote === null ? failed('No such remote') : ok(`${remote}\n`);
};

const forgeReplies = (call: Call) => {
  const command = call.args.slice(0, 2).join(' ');
  switch (command) {
    case 'pr list':
    case 'mr list':
      return ok('[]');
    case 'pr create':
      return ok(`${PR_URL}\n`);
    case 'mr create':
      return ok(`${MR_URL}\n`);
    case 'issue list':
      return ok('[]');
    case 'issue create':
      return ok(`${ISSUE_URL}\n`);
    case 'auth status':
      return ok();
    default:
      throw new Error(
        `unexpected forge call: ${call.command} ${call.args.join(' ')}`,
      );
  }
};

const respondTo = (remote: string | null) => (call: Call) =>
  call.command === 'git' ? gitReplies(remote)(call) : forgeReplies(call);

const clientWith = (remote: string | null, config?: ForgeConfig) => {
  const { port, calls } = scriptedProcess(respondTo(remote));
  const client = createForge({ process: port, fs: createNodeFs(), config });
  return { client, calls };
};

const binariesUsed = (calls: Call[]): string[] => [
  ...new Set(calls.map((call) => call.command)),
];

describe('forge client', () => {
  it('offers every git and forge operation on one flat client', () => {
    const { client } = clientWith(null);

    expect(
      OPERATIONS.filter((name) => typeof client[name] !== 'function'),
    ).toEqual([]);
  });

  it('publishes through gh when origin is a GitHub remote', async () => {
    const { client, calls } = clientWith('git@github.com:acme/repo.git');

    const result = await client.publishPr(spec());

    expect(result).toEqual({ url: PR_URL, number: 7, warnings: [] });
    expect(calls.some((call) => call.command === 'gh')).toBe(true);
    expect(calls.some((call) => call.command === 'glab')).toBe(false);
  });

  it('publishes through glab when origin is a GitLab remote', async () => {
    const { client, calls } = clientWith('https://gitlab.com/acme/repo.git');

    const result = await client.publishPr(spec());

    expect(result).toEqual({ url: MR_URL, number: 3, warnings: [] });
    expect(binariesUsed(calls)).toContain('glab');
    expect(binariesUsed(calls)).not.toContain('gh');
  });

  it('lets the configured provider win over the origin remote', async () => {
    const { client, calls } = clientWith('git@github.com:acme/repo.git', {
      provider: 'gitlab',
    });

    await client.publishPr(spec());

    expect(binariesUsed(calls)).toContain('glab');
    expect(binariesUsed(calls)).not.toContain('gh');
  });

  it('passes the configured host to the forge CLI', async () => {
    const { client, calls } = clientWith('git@code.example.com:acme/repo.git', {
      provider: 'github',
      host: 'git.acme.test',
    });

    expect(await client.checkAuth('/work/a')).toBe(true);

    expect(calls.find((call) => call.command === 'gh')!.args).toEqual([
      'auth',
      'status',
      '--hostname',
      'git.acme.test',
    ]);
  });

  it('fails with a hint when origin names no known forge and no provider is set', async () => {
    const { client, calls } = clientWith('git@code.example.com:acme/repo.git');

    await expect(client.publishPr(spec())).rejects.toBeInstanceOf(ForgeError);
    await expect(client.publishPr(spec())).rejects.toThrow('set provider');
    expect(calls.some((call) => call.command !== 'git')).toBe(false);
  });

  it('fails when there is no origin remote and no provider is set', async () => {
    const { client } = clientWith(null);

    await expect(client.getPrStatus('/work/a', 7)).rejects.toThrow(
      'set provider',
    );
  });

  it('blocks a publish before any forge CLI runs when beforePublish throws', async () => {
    const { client, calls } = clientWith('git@github.com:acme/repo.git', {
      beforePublish: () => {
        throw new ForgeError('secret found, nothing sent to the forge');
      },
    });

    await expect(client.publishPr(spec())).rejects.toThrow('secret found');
    expect(calls.some((call) => call.command === 'gh')).toBe(false);
  });

  it('gives beforePublish the spec it is about to publish', async () => {
    const seen: unknown[] = [];
    const { client } = clientWith('git@github.com:acme/repo.git', {
      beforePublish: (published) => {
        seen.push(published);
      },
    });

    await client.publishPr(spec());

    expect(seen).toEqual([spec()]);
  });

  it('blocks an issue before any forge CLI runs when beforePublish throws', async () => {
    const { client, calls } = clientWith('git@github.com:acme/repo.git', {
      beforePublish: () => {
        throw new ForgeError('secret found, nothing sent to the forge');
      },
    });

    await expect(client.upsertIssue(issue())).rejects.toThrow('secret found');
    expect(calls.some((call) => call.command === 'gh')).toBe(false);
  });

  it('gives beforePublish the issue it is about to upsert', async () => {
    const seen: unknown[] = [];
    const { client } = clientWith('git@github.com:acme/repo.git', {
      beforePublish: (published) => {
        seen.push(published);
      },
    });

    await client.upsertIssue(issue());

    expect(seen).toEqual([issue()]);
  });

  it('creates an issue through glab when origin is a GitLab remote', async () => {
    const { client, calls } = clientWith('https://gitlab.com/acme/repo.git');

    const result = await client.upsertIssue(issue());

    expect(result.url).toBe(ISSUE_URL);
    expect(binariesUsed(calls)).toContain('glab');
    expect(binariesUsed(calls)).not.toContain('gh');
  });

  it('keeps git operations working when beforePublish refuses every publish', async () => {
    const { client } = clientWith('git@github.com:acme/repo.git', {
      beforePublish: () => {
        throw new ForgeError('refused');
      },
    });

    expect(await client.currentBranch('/work/a')).toBe('main');
  });

  it('touches only git and the forge CLI it routes to', async () => {
    const { client, calls } = clientWith('git@github.com:acme/repo.git');

    await client.publishPr(spec());

    expect(binariesUsed(calls).sort()).toEqual(['gh', 'git']);
  });
});
