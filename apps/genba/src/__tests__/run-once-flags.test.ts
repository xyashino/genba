import { realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createNodeFs } from '@repo/host/fs/node-fs';
import { runCli } from '../cli/main.ts';
import type { CliDeps } from '../cli/context.ts';
import { EXIT } from '../domain/exit-codes.ts';

const root = realpathSync(tmpdir());

const gitWith = (overrides: Partial<CliDeps['git']>): CliDeps['git'] =>
  overrides as CliDeps['git'];

const repoProcess: Partial<CliDeps['process']> = {
  run: async () => ({ exitCode: 0, stdout: `${root}/.git\n`, stderr: '' }),
};

const depsWith = (
  overrides: Partial<CliDeps> = {},
  errors: string[] = [],
): CliDeps => ({
  cwd: root,
  port: 7072,
  selfCommand: [],
  buildCommit: null,
  sourceDir: null,
  binaryPath: 'genba',
  fs: createNodeFs(),
  readTextIfPresent: () => undefined,
  git: gitWith({ hasCommit: async () => true }),
  process: repoProcess as CliDeps['process'],
  catalog: {} as CliDeps['catalog'],
  forgeOf: () => {
    throw new Error('no forge in this test');
  },
  out: () => undefined,
  err: (text) => errors.push(text),
  ...overrides,
});

describe('genba run local flags', () => {
  let errors: string[];

  beforeEach(() => {
    errors = [];
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([
    ['--no-deliver'],
    ['--slug', 'alt'],
    ['--line', 'fast'],
    ['--base', 'main'],
  ])('refuses %s without --once', async (...flags) => {
    const code = await runCli(
      ['run', 'order.md', ...flags],
      depsWith({}, errors),
    );

    expect(code).toBe(EXIT.refused);
    expect(errors.join('\n')).toContain(
      '--no-deliver, --slug, --line and --base need --once',
    );
  });

  it('refuses a slug that is not a lowercase order slug', async () => {
    const code = await runCli(
      ['run', 'order.md', '--once', '--slug', 'Bad_Name'],
      depsWith({}, errors),
    );

    expect(code).toBe(EXIT.refused);
    expect(errors.join('\n')).toContain('--slug "Bad_Name"');
  });

  it('refuses an empty slug', async () => {
    const code = await runCli(
      ['run', 'order.md', '--once', '--slug', ''],
      depsWith({}, errors),
    );

    expect(code).toBe(EXIT.refused);
    expect(errors.join('\n')).toContain('--slug ""');
  });

  it('refuses a line with no line file in the repo', async () => {
    const code = await runCli(
      ['run', 'order.md', '--once', '--line', 'fast'],
      depsWith({ readTextIfPresent: () => undefined }, errors),
    );

    expect(code).toBe(EXIT.refused);
    expect(errors.join('\n')).toContain('--line "fast"');
  });

  it('refuses a base that does not resolve to a commit', async () => {
    const code = await runCli(
      ['run', 'order.md', '--once', '--base', 'nope'],
      depsWith(
        {
          git: gitWith({ hasCommit: async () => false }),
        },
        errors,
      ),
    );

    expect(code).toBe(EXIT.refused);
    expect(errors.join('\n')).toContain('--base "nope" does not resolve');
  });
});
