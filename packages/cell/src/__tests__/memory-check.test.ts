import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createNodeFs } from '@repo/host/fs/node-fs';
import { memoryProblemsOf } from '../domain/memory.ts';

const tempDirs: string[] = [];

const repoWith = (files: Record<string, string>): string => {
  const repo = mkdtempSync(join(tmpdir(), 'genba-memory-check-'));
  tempDirs.push(repo);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(repo, path)), { recursive: true });
    writeFileSync(join(repo, path), text);
  }
  return repo;
};

const page = (...sources: string[]): string =>
  [
    '---',
    'title: Topic',
    'summary: One line',
    ...(sources.length > 0
      ? ['sources:', ...sources.map((source) => `  - "${source}"`)]
      : []),
    '---',
  ].join('\n');

const problemsOf = (repo: string): Promise<string[]> =>
  memoryProblemsOf(createNodeFs(), repo, '.genba/memory');

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('repo memory check', () => {
  it('accepts pages backed by repo files', async () => {
    const repo = repoWith({
      '.genba/memory/sessions/ord-1.md': page(),
      '.genba/memory/knowledge/topic.md': page(
        '.genba/memory/sessions/ord-1.md',
      ),
    });

    expect(await problemsOf(repo)).toEqual([]);
  });

  it('rejects sources that are not repo files', async () => {
    const repo = repoWith({
      'docs/a.md': '# A',
      '.genba-local/runs/ord-1/summary.md': '# local',
      '.genba/memory/knowledge/topic.md': page(
        'PR #48',
        'docs',
        'decisions/missing.md',
        '../outside.md',
        '.genba-local/runs/ord-1/summary.md',
      ),
    });

    const problems = await problemsOf(repo);

    expect(problems).toHaveLength(5);
    expect(problems[0]).toBe(
      'source "PR #48" in .genba/memory/knowledge/topic.md is not a file in the repo',
    );
  });

  it('requires sources on knowledge and notes pages only', async () => {
    const repo = repoWith({
      '.genba/memory/notes/ci/stubs.md': page(),
      '.genba/memory/sessions/index.md': page(),
      '.genba/memory/knowledge/bare.md': '# no frontmatter',
    });

    expect(await problemsOf(repo)).toEqual([
      'missing "title" in .genba/memory/knowledge/bare.md',
      'missing "summary" in .genba/memory/knowledge/bare.md',
      'missing "sources" in .genba/memory/knowledge/bare.md',
      'missing "sources" in .genba/memory/notes/ci/stubs.md',
    ]);
  });

  it.each([
    [
      'the newer decision declares it',
      { 'decisions/new.md': '---\nsupersedes: old\n---' },
    ],
    [
      'only the ledger records it',
      {
        'decisions/new.md': '---\n---',
        '.genba/memory/decisions.md': '- old: superseded - new\n',
      },
    ],
  ])('stops pages citing a replaced decision when %s', async (_, files) => {
    const repo = repoWith({
      'decisions/old.md': '---\n---',
      '.genba/memory/knowledge/topic.md': page('decisions/old.md'),
      '.genba/memory/sessions/ord-1.md': page('decisions/old.md'),
      ...files,
    });

    expect(await problemsOf(repo)).toEqual([
      'source "decisions/old.md" in .genba/memory/knowledge/topic.md is superseded by decisions/new.md',
    ]);
  });

  it('rejects decision records that do not hold', async () => {
    const repo = repoWith({
      'decisions/a.md': '---\n---',
      'decisions/b.md': '---\n---',
      '.genba/memory/decisions.md': [
        '- a: cited',
        '- b: skipped',
        '- b: skipped - tooling noise',
        '- b: skipped - again',
        '- gone: skipped - typo',
      ].join('\n'),
    });
    const ledger = '.genba/memory/decisions.md';

    expect(await problemsOf(repo)).toEqual([
      `invalid decision record "- b: skipped" in ${ledger}`,
      'decision "a" is recorded as cited, but no page cites it',
      `decision "b" is recorded twice in ${ledger}`,
      `unknown decision "gone" in ${ledger}`,
    ]);
  });
});
