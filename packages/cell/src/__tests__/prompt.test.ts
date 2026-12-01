import { describe, expect, it } from 'vitest';
import { assemblePrompt } from '../runtime/prompt.ts';
import type { Guidance } from '../runtime/prompt.ts';
import { reportedRules } from './support/rules-parser.ts';

const guidanceOf = (overrides: Partial<Guidance>): Guidance => ({
  rules: [],
  skills: [],
  fallback: [],
  ...overrides,
});

describe('station prompt rules', () => {
  it('puts inlined rules above the role body, without their frontmatter', () => {
    const prompt = assemblePrompt(
      guidanceOf({
        rules: [
          {
            path: '.agents/rules/coding.md',
            content:
              '---\ntrigger: always_on\n---\n\n## Coding\n\nKeep it small\n',
          },
        ],
      }),
      'ROLE BODY',
      'FOOTER',
    );

    expect(prompt.indexOf('### .agents/rules/coding.md')).toBeLessThan(
      prompt.indexOf('ROLE BODY'),
    );
    expect(prompt).toContain('## Coding\n\nKeep it small');
    expect(prompt).not.toContain('trigger: always_on');
    expect(prompt.endsWith('ROLE BODY\n\nFOOTER')).toBe(true);
  });

  it('lists rule paths instead of inlining them when they exceed the byte budget', () => {
    const prompt = assemblePrompt(
      guidanceOf({
        rules: [{ path: '.agents/rules/huge.md', content: 'x'.repeat(16_385) }],
      }),
      'ROLE BODY',
      'FOOTER',
    );

    expect(prompt).toContain('Read each file in full before you start');
    expect(prompt).toContain('- `.agents/rules/huge.md`');
    expect(prompt).not.toContain('x'.repeat(100));
  });

  it('inlines the repo instruction files when the role lists no rules', () => {
    const prompt = assemblePrompt(
      guidanceOf({
        fallback: [{ path: 'AGENTS.md', content: '# Agents\n\nBe kind\n' }],
      }),
      'ROLE BODY',
      'FOOTER',
    );

    expect(prompt).toContain('### AGENTS.md\n\n# Agents\n\nBe kind');
    expect(prompt.indexOf('### AGENTS.md')).toBeLessThan(
      prompt.indexOf('ROLE BODY'),
    );
  });

  it('adds no rules section when the role lists no rules and the repo has no instruction files', () => {
    const prompt = assemblePrompt(guidanceOf({}), 'ROLE BODY', 'FOOTER');

    expect(prompt).toBe('ROLE BODY\n\nFOOTER');
  });

  it('reports every inlined rule file even when rule bodies contain their own headings', () => {
    const prompt = assemblePrompt(
      guidanceOf({
        rules: [
          { path: '.agents/rules/coding.md', content: '## Coding\n\nSmall\n' },
          { path: '.agents/rules/git.md', content: '## Git\n\nNo artifacts\n' },
        ],
      }),
      'ROLE BODY',
      '## Skills\n\nFOOTER',
    );

    expect(reportedRules(prompt)).toEqual([
      '.agents/rules/coding.md',
      '.agents/rules/git.md',
    ]);
  });

  it('reports the listed rule paths when rules fall back to the path list', () => {
    const prompt = assemblePrompt(
      guidanceOf({
        rules: [{ path: '.agents/rules/huge.md', content: 'x'.repeat(20_000) }],
      }),
      'ROLE BODY',
      '## Skills\n\nFOOTER',
    );

    expect(reportedRules(prompt)).toEqual(['.agents/rules/huge.md']);
  });
});
