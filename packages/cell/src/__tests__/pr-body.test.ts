import { describe, expect, it } from 'vitest';
import {
  decisionOf,
  prTitleOf,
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

describe('builder report', () => {
  it('replaces internal .cell paths with a neutral label', () => {
    expect(stripCellPaths('Read `.cell/build/report.md` now')).toBe(
      'Read `genba run file` now',
    );
  });
});
