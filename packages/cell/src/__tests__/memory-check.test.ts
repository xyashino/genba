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

  it('allows decisions to cite historical sources removed later', async () => {
    const repo = repoWith({
      '.genba/memory/decisions/20261204-000823-old.md':
        '---\nsummary: Old choice\nwhy: Historical context\nsources:\n  - docs/removed.md\n---\n\n- Kept for history\n',
    });

    expect(await problemsOf(repo)).toEqual([]);
  });

  it('stops pages citing a decision that a newer one replaced', async () => {
    const old = '.genba/memory/decisions/old.md';
    const repo = repoWith({
      [old]: '---\nsummary: Old\nwhy: First choice\n---',
      '.genba/memory/decisions/new.md':
        '---\nsummary: New\nwhy: Better\nsupersedes: old\n---',
      '.genba/memory/knowledge/topic.md': page(old),
      '.genba/memory/sessions/ord-1.md': page(old),
    });

    expect(await problemsOf(repo)).toEqual([
      `source "${old}" is superseded by .genba/memory/decisions/new.md in .genba/memory/knowledge/topic.md`,
    ]);
  });

  it('requires a reason and a real replaced entry on decisions', async () => {
    const repo = repoWith({
      '.genba/memory/decisions/new.md':
        '---\nsummary: New\nsupersedes: gone\n---',
    });

    expect(await problemsOf(repo)).toEqual([
      'missing "why" in .genba/memory/decisions/new.md',
      'unknown "supersedes" gone in .genba/memory/decisions/new.md',
    ]);
  });
});
