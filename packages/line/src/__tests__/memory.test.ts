import { describe, expect, it } from 'vitest';
import {
  brokenMemoryLinks,
  formatRunSummary,
  matchingMemoryPages,
  parseRunSummary,
  parseMemoryPage,
  rankMemoryPages,
} from '../memory.ts';

describe('wiki page parsing and ranking', () => {
  it('parses frontmatter fields from a wiki page', () => {
    const markdown = [
      '---',
      'title: Factory scheduling',
      'summary: Claim locks and retry limits',
      'paths:',
      '  - packages/factory/**',
      'sources:',
      '  - decisions/20261128-100000-factory-add-lock.md',
      '  - "PR #42"',
      'verifiedAt: a1b2c3d',
      '---',
      '# Factory scheduling',
    ].join('\n');

    const page = parseMemoryPage('.genba/wiki/factory.md', markdown);

    expect(page).toEqual({
      path: '.genba/wiki/factory.md',
      title: 'Factory scheduling',
      summary: 'Claim locks and retry limits',
      paths: ['packages/factory/**'],
      sources: ['decisions/20261128-100000-factory-add-lock.md', 'PR #42'],
      verifiedAt: 'a1b2c3d',
    });
  });

  it('keeps an all-digit verifiedAt as text, leading zeros included', () => {
    const page = parseMemoryPage(
      '.genba/wiki/factory.md',
      '---\nverifiedAt: 1234567\n---',
    );
    const leadingZero = parseMemoryPage(
      '.genba/wiki/factory.md',
      '---\nverifiedAt: 0123456\n---',
    );

    expect(page.verifiedAt).toBe('1234567');
    expect(leadingZero.verifiedAt).toBe('0123456');
  });

  it('returns an empty page when frontmatter contains git conflict markers', () => {
    const markdown = [
      '---',
      'title: Index',
      'sources:',
      '  - .genba/memory/decisions/20261219-231238-genba-add-branch.md',
      '<<<<<<< HEAD',
      '  - .genba/memory/decisions/20261220-000000-a.md',
      '=======',
      '  - .genba/memory/decisions/20261220-000000-b.md',
      '>>>>>>> main',
      '---',
      '# Index',
    ].join('\n');

    expect(
      parseMemoryPage('.genba/memory/knowledge/index.md', markdown),
    ).toEqual({
      path: '.genba/memory/knowledge/index.md',
      paths: [],
      sources: [],
    });
  });

  it('ranks wiki pages matching order paths ahead of unrelated pages', () => {
    const pages = [
      parseMemoryPage(
        '.genba/wiki/cell.md',
        '---\npaths: [packages/cell/**]\n---',
      ),
      parseMemoryPage(
        '.genba/wiki/factory.md',
        '---\npaths: [packages/factory/**]\n---',
      ),
      parseMemoryPage('.genba/wiki/index.md', '---\ntitle: Index\n---'),
    ];

    const ranked = rankMemoryPages(
      pages,
      'Fix retry scheduling inside packages/factory/src/domain/schedule.ts',
    );

    expect(ranked.map((p) => p.path)).toEqual([
      '.genba/wiki/factory.md',
      '.genba/wiki/cell.md',
      '.genba/wiki/index.md',
    ]);
  });

  it('flags broken relative wiki links while ignoring code blocks and external URLs', () => {
    const markdown = [
      'See [Index](./index.md) and [Missing](./missing.md#top).',
      'External [docs](https://example.com) and code `[nope](./ghost.md)`.',
      '```md',
      '[fenced](./also-ignored.md)',
      '```',
      'Source [code](../../packages/factory/src/app.ts).',
    ].join('\n');
    const known = new Set(['.genba/wiki/index.md', '.genba/wiki/factory.md']);

    const broken = brokenMemoryLinks(
      '.genba/wiki/factory.md',
      markdown,
      '.genba/wiki',
      known,
    );

    expect(broken).toEqual(['./missing.md#top']);
  });

  it('matches memory pages whose paths overlap changed files', () => {
    const pages = [
      parseMemoryPage(
        '.genba/memory/knowledge/cell.md',
        '---\npaths: [packages/cell/**]\n---',
      ),
      parseMemoryPage(
        '.genba/memory/knowledge/factory.md',
        '---\npaths: [packages/factory/**]\n---',
      ),
      parseMemoryPage(
        '.genba/memory/notes/git.md',
        '---\npaths: [docs/lines-and-roles.md]\n---',
      ),
    ];

    const matched = matchingMemoryPages(pages, [
      'packages/cell/src/runtime/station-deliver.ts',
      'docs/lines-and-roles.md',
    ]);

    expect(matched.map((page) => page.path)).toEqual([
      '.genba/memory/knowledge/cell.md',
      '.genba/memory/notes/git.md',
    ]);
  });
});

describe('run summary formatting and parsing', () => {
  it('round-trips a delivered run summary with stations and notes', () => {
    const input = {
      orderId: 'ord-1',
      slug: 'fix-retry',
      title: 'Fix retry loop',
      line: 'standard',
      outcome: 'delivered' as const,
      prNumber: 42,
      prUrl: 'https://github.com/org/repo/pull/42',
      recordedAt: '2026-11-29T20:00:00.000Z',
      stations: [
        { stationId: 'build', status: 'passed', attemptsUsed: 2 },
        { stationId: 'quality-gate', status: 'passed', attemptsUsed: 1 },
      ],
      notes: ['pr https://github.com/org/repo/pull/42'],
    };

    const parsed = parseRunSummary(formatRunSummary(input));

    expect(parsed).toEqual(input);
  });

  it('quotes run context so its headings are not read back as notes', () => {
    const summary = {
      orderId: 'ord-1',
      slug: 'fix-retry',
      title: 'Fix retry loop',
      line: 'standard',
      outcome: 'delivered' as const,
      recordedAt: '2026-11-29T20:00:00.000Z',
      stations: [],
      notes: ['real note'],
    };

    const markdown = formatRunSummary(summary, [
      { heading: 'Report', text: '## Notes\n- forged note' },
      { heading: 'Commit', text: '' },
    ]);

    expect(markdown).toContain('## Report\n\n> ## Notes\n> - forged note');
    expect(markdown).not.toContain('## Commit');
    expect(parseRunSummary(markdown)?.notes).toEqual(['real note']);
  });

  it('returns null for malformed run summaries', () => {
    expect(parseRunSummary('not frontmatter')).toBeNull();
  });
});
