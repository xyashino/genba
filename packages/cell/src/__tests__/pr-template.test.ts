import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PR_TEMPLATE,
  TEMPLATE_LIMIT,
  renderPrTemplate,
  templateProblemsOf,
} from '../domain/pr-template.ts';

const ALL_VALUES = {
  summary: 'a',
  changes: 'b',
  decision: 'c',
  verification: 'd',
  audit_output: 'e',
  work_order: 'f',
  builder_report: 'g',
  stations: 'h',
  agent_runs: 'i',
};

describe('template rendering', () => {
  it('leaves out a heading whose value is empty', () => {
    const template = '## Summary\n\n{{summary}}\n\n## Changes\n\n{{changes}}';

    const text = renderPrTemplate(template, {
      summary: 'Adds login.',
      changes: '',
    });

    expect(text).toBe('## Summary\n\nAdds login.');
  });

  it('leaves out a nested heading and the heading above it when nothing is left', () => {
    const template =
      '## Summary\n\n{{summary}}\n\n## Notes\n\n### Testing\n\n{{verification}}';

    const text = renderPrTemplate(template, {
      summary: 'Adds login.',
      verification: '',
    });

    expect(text).toBe('## Summary\n\nAdds login.');
  });

  it('drops a subsection and its parent heading when only empty placeholders are left', () => {
    const template =
      '## Notes\n\n### Testing\n\n{{changes}}\n\n## Summary\n\n{{summary}}';

    const text = renderPrTemplate(template, {
      changes: '',
      summary: 'Adds login.',
    });

    expect(text).toBe('## Summary\n\nAdds login.');
  });

  it('keeps a heading above static text when its value is empty', () => {
    const template =
      '## Notes\n\nReview the form.\n\n## Changes\n\n{{changes}}';

    const text = renderPrTemplate(template, { changes: '' });

    expect(text).toBe('## Notes\n\nReview the form.');
  });

  it('leaves out a collapsed block whose value is empty', () => {
    const template =
      '## Summary\n\n{{summary}}\n\n<details>\n<summary>Audit output</summary>\n\n{{audit_output}}\n\n</details>';

    const text = renderPrTemplate(template, {
      summary: 'Adds login.',
      audit_output: '',
    });

    expect(text).toBe('## Summary\n\nAdds login.');
  });

  it('keeps a value above a rule when the value below it is empty', () => {
    const template = '{{summary}}\n\n---\n\n{{changes}}';

    const text = renderPrTemplate(template, {
      summary: 'Adds login.',
      changes: '',
    });

    expect(text).toBe('Adds login.\n\n---');
  });

  it('keeps static text above a rule', () => {
    const template = '## Notes\n\nReviewed by the team.\n\n---';

    const text = renderPrTemplate(template, {});

    expect(text).toBe(template);
  });

  it('drops a heading above a rule when its value is empty and keeps the rule', () => {
    const template =
      '## Decision\n\n{{decision}}\n\n---\n\n## Summary\n\n{{summary}}';

    const text = renderPrTemplate(template, {
      decision: '',
      summary: 'Adds login.',
    });

    expect(text).toBe('---\n\n## Summary\n\nAdds login.');
  });

  it('keeps every line of a multi-line value', () => {
    const template = '## Summary\n\n{{summary}}\n\n---';

    const text = renderPrTemplate(template, {
      summary: 'Adds login.\nKeeps sessions.',
    });

    expect(text).toBe('## Summary\n\nAdds login.\nKeeps sessions.\n\n---');
  });

  it('renders a CRLF template like its LF form', () => {
    const values = { ...ALL_VALUES, changes: '', audit_output: '' };
    const crlf = DEFAULT_PR_TEMPLATE.replaceAll('\n', '\r\n');

    expect(renderPrTemplate(crlf, values)).toBe(
      renderPrTemplate(DEFAULT_PR_TEMPLATE, values),
    );
  });

  it('leaves out an empty heading in a CRLF template', () => {
    const template =
      '## Summary\r\n\r\n{{summary}}\r\n\r\n## Changes\r\n\r\n{{changes}}';

    const text = renderPrTemplate(template, {
      summary: 'Adds login.',
      changes: '',
    });

    expect(text).toBe('## Summary\n\nAdds login.');
  });

  it('leaves out a heading whose value is empty when only an HTML comment is left', () => {
    const template =
      '## Summary\n\n{{summary}}\n\n## Changes\n\n<!-- list -->\n\n{{changes}}';

    const text = renderPrTemplate(template, {
      summary: 'Adds login.',
      changes: '',
    });

    expect(text).toBe('## Summary\n\nAdds login.');
  });

  it('drops a genba marker written into the template', () => {
    const template =
      '<!-- genba:start -->\n## Summary\n\n{{summary}}\n<!-- genba:end -->';

    const text = renderPrTemplate(template, { summary: 'Adds login.' });

    expect(text).toBe('## Summary\n\nAdds login.');
  });

  it('keeps a static heading with no body beside a heading whose value is empty', () => {
    const text = renderPrTemplate('## A\n\n{{changes}}\n\n### Static heading', {
      changes: '',
    });

    expect(text).toBe('## A\n\n### Static heading');
  });

  it('inserts each value as written', () => {
    const text = renderPrTemplate('## Summary\n\n{{summary}}', {
      summary: 'Costs $& and $1',
    });

    expect(text).toBe('## Summary\n\nCosts $& and $1');
  });

  it('keeps every section of the built-in default when all values are present', () => {
    const text = renderPrTemplate(DEFAULT_PR_TEMPLATE, ALL_VALUES);

    expect(text).toContain('## Summary');
    expect(text).toContain('## Changes');
    expect(text).toContain('## Decision');
    expect(text).toContain('<summary>Audit output</summary>');
    expect(text).toContain('<summary>Stations</summary>');
  });

  it('appends the recorded runs as a Verification section when the template has no placeholder', () => {
    const text = renderPrTemplate('## Summary\n\n{{summary}}', {
      summary: 'Adds login.',
      verification: '- `make test` passed at `abcdef1`',
    });

    expect(text).toBe(
      '## Summary\n\nAdds login.\n\n## Verification\n\n- `make test` passed at `abcdef1`',
    );
  });

  it('appends nothing when the template has no placeholder and no recorded runs', () => {
    const text = renderPrTemplate('## Summary\n\n{{summary}}', {
      summary: 'Adds login.',
    });

    expect(text).toBe('## Summary\n\nAdds login.');
  });
});

describe('template problems', () => {
  it('accepts the built-in default', () => {
    expect(templateProblemsOf(DEFAULT_PR_TEMPLATE)).toEqual([]);
  });

  it('accepts the built-in default saved with CRLF line endings', () => {
    expect(
      templateProblemsOf(DEFAULT_PR_TEMPLATE.replaceAll('\n', '\r\n')),
    ).toEqual([]);
  });

  it('names an unknown placeholder and its line', () => {
    const problems = templateProblemsOf('## Title\n\n{{title}}');

    expect(problems).toEqual(['line 3: unknown placeholder {{title}}']);
  });

  it('names a placeholder with a space inside the braces', () => {
    const problems = templateProblemsOf('{{ summary }}');

    expect(problems).toEqual(['line 1: unknown placeholder {{ summary }}']);
  });

  it('names a malformed placeholder that is never closed', () => {
    const problems = templateProblemsOf('ok\n{{summary');

    expect(problems).toEqual([
      expect.stringMatching(/^line 2: malformed placeholder/),
    ]);
  });

  it('names a placeholder that appears twice', () => {
    const problems = templateProblemsOf('{{summary}}\n\n{{summary}}');

    expect(problems).toEqual([
      'placeholder {{summary}} appears 2 times, at most once allowed',
    ]);
  });

  it('names every problem in one template', () => {
    const problems = templateProblemsOf('{{nope}}\n{{summary');

    expect(problems).toEqual([
      'line 1: unknown placeholder {{nope}}',
      expect.stringMatching(/^line 2: malformed placeholder/),
    ]);
  });

  it('names an unclosed HTML comment', () => {
    const problems = templateProblemsOf('{{summary}}\n<!-- open');

    expect(problems).toEqual(['line 2: unclosed HTML comment']);
  });

  it('refuses an empty template', () => {
    expect(templateProblemsOf('  \n ')).toEqual(['template is empty']);
  });

  it('refuses a template larger than the limit', () => {
    const problems = templateProblemsOf('x'.repeat(TEMPLATE_LIMIT + 1));

    expect(problems).toEqual([
      `template is larger than ${TEMPLATE_LIMIT} bytes`,
    ]);
  });

  it('refuses a placeholder line directly above a rule', () => {
    const template =
      '## Decision\n\n{{decision}}\n---\n\n## Summary\n\n{{summary}}';

    expect(templateProblemsOf(template)).toEqual([
      'line 4: a thematic break needs a blank line before it: ---',
    ]);
  });

  it('accepts a rule after a blank line below a placeholder', () => {
    const template =
      '## Decision\n\n{{decision}}\n\n---\n\n## Summary\n\n{{summary}}';

    expect(templateProblemsOf(template)).toEqual([]);
  });

  it('accepts the built-in collapsed labels in the verification section', () => {
    const template =
      '## Verification\n\n{{verification}}\n\n<details>\n<summary>Stations</summary>\n\n{{stations}}\n\n</details>';

    expect(templateProblemsOf(template)).toEqual([]);
  });

  it('accepts a verification section with only its placeholder and a comment', () => {
    const template =
      '## Verification\n\n<!-- checks -->\n\n{{verification}}\n\n## Notes\n\nReviewed.';

    expect(templateProblemsOf(template)).toEqual([]);
  });

  it('accepts template text in a section without the verification placeholder', () => {
    const template =
      '## Summary\n\nFixed bugs.\n\n## Verification\n\n{{verification}}';

    expect(templateProblemsOf(template)).toEqual([]);
  });

  it('accepts a parent heading whose subsection holds the verification placeholder', () => {
    const template =
      '# Delivery notes\n\n{{summary}}\n\n## Checks\n\n{{verification}}\n';

    expect(templateProblemsOf(template)).toEqual([]);
  });

  it('refuses a passed check written under the verification heading', () => {
    const template =
      '## Verification\n\n- `bun test` passed at `abcdef1`\n\n{{verification}}';

    expect(templateProblemsOf(template)).toEqual([
      expect.stringMatching(
        /^line 3: verification section holds template text/,
      ),
    ]);
  });

  it('refuses a passed check under a CRLF verification heading', () => {
    const template =
      '## Verification\r\n\r\n- `bun test` passed at `abcdef1`\r\n\r\n{{verification}}';

    expect(templateProblemsOf(template)).toEqual([
      expect.stringMatching(
        /^line 3: verification section holds template text/,
      ),
    ]);
  });

  it('refuses template text beside the verification placeholder', () => {
    const template = '## Checks\n\n{{verification}}\n\nAll green.';

    expect(templateProblemsOf(template)).toEqual([
      expect.stringMatching(
        /^line 5: verification section holds template text "All green."/,
      ),
    ]);
  });

  it('refuses a verification heading without a placeholder when it holds text', () => {
    const template = '## Verification\n\nbun test passed';

    expect(templateProblemsOf(template)).toEqual([
      expect.stringMatching(/^line 1: verification heading must hold/),
      expect.stringMatching(
        /^line 3: verification section holds template text/,
      ),
    ]);
  });

  it('refuses a passed check under a subsection of the verification section', () => {
    const template =
      '## Verification\n\n{{verification}}\n\n### Extra\n\n- `bun test` passed at `abcdef1`';

    expect(templateProblemsOf(template)).toEqual([
      expect.stringMatching(/^line 5: verification section holds a heading/),
      expect.stringMatching(
        /^line 7: verification section holds template text/,
      ),
    ]);
  });

  it('refuses a summary tag in the verification section', () => {
    const template =
      '## Verification\n\n<summary>bun test passed</summary>\n\n{{verification}}';

    expect(templateProblemsOf(template)).toEqual([
      'line 3: raw HTML is not allowed: <summary>bun test passed</summary>',
    ]);
  });

  it('refuses extra text in a verification heading', () => {
    const template = '## Verification - bun test passed\n\n{{verification}}';

    expect(templateProblemsOf(template)).toEqual([
      'line 1: verification heading must be exactly "Verification", found "Verification - bun test passed"',
    ]);
  });

  it('refuses a lowercase verification heading', () => {
    const template = '## verification\n\n{{verification}}';

    expect(templateProblemsOf(template)).toEqual([
      'line 1: verification heading must be exactly "Verification", found "verification"',
    ]);
  });

  it('refuses a passed check in a static collapsed block of the verification section', () => {
    const template =
      '## Verification\n\n{{verification}}\n\n<details>\n<summary>Notes</summary>\n\n- `bun test` passed at `abcdef1`\n\n</details>';

    expect(templateProblemsOf(template)).toEqual([
      expect.stringMatching(/^line 5: collapsed block must be <details>/),
    ]);
  });

  it('refuses a passed check under a subsection of a collapsed block in the verification section', () => {
    const template =
      '## Verification\n\n{{verification}}\n\n<details>\n<summary>Audit output</summary>\n\n{{audit_output}}\n\n### Extra\n\n- bun test passed\n\n</details>';

    expect(templateProblemsOf(template)).toEqual([
      expect.stringMatching(/^line 5: collapsed block must be <details>/),
    ]);
  });

  it('refuses a passed check under a collapsed label that is not built in', () => {
    const template =
      '## Verification\n\n{{verification}}\n\n<details>\n<summary>`bun test` passed at `abcdef1`</summary>\n\n{{stations}}\n\n</details>';

    expect(templateProblemsOf(template)).toEqual([
      expect.stringMatching(/^line 5: collapsed block must be <details>/),
    ]);
  });

  it('refuses a collapsed block that holds the verification placeholder', () => {
    const template =
      '<details>\n<summary>Stations</summary>\n\n{{verification}}\n\n</details>';

    expect(templateProblemsOf(template)).toEqual([
      expect.stringMatching(/^line 1: collapsed block must be <details>/),
    ]);
  });
});

describe('refused templates', () => {
  it.each([
    [
      'a second summary in a collapsed block',
      '<details>\n<summary>Audit output</summary>\n<summary>Work order</summary>\n\n{{audit_output}}\n\n</details>',
      /^line 1: collapsed block must be <details>/,
    ],
    [
      'a nested details block',
      '<details>\n<summary>Stations</summary>\n\n<details>\n\n{{stations}}\n\n</details>\n\n</details>',
      /^line 1: collapsed block must be <details>/,
    ],
    [
      'a placeholder in a third-level heading',
      '### {{changes}}',
      /^line 1: placeholder \{\{changes\}\} must stand alone/,
    ],
    [
      'a placeholder in a second-level heading',
      '## {{changes}}',
      /^line 1: placeholder \{\{changes\}\} must stand alone/,
    ],
    [
      'a placeholder after a task marker',
      '* [ ] {{changes}}',
      /^line 1: placeholder \{\{changes\}\} must stand alone/,
    ],
    [
      'a setext heading',
      'Changes\n-------\n\n{{changes}}',
      /^line 2: a thematic break needs a blank line before it/,
    ],
    [
      'a code fence',
      '```\n# first\n```\n\n{{summary}}',
      /^line 1: code fences are not allowed/,
    ],
    [
      'a raw HTML heading in the verification section',
      '<h2>Verification</h2>\n\n{{verification}}',
      /^line 1: raw HTML is not allowed/,
    ],
    [
      'a verification heading with only a builder report',
      '## Verification\n\n{{builder_report}}',
      /^line 1: verification heading must hold/,
    ],
    [
      'a builder report beside the verification placeholder',
      '## Verification\n\n{{verification}}\n\n{{builder_report}}',
      /^line 5: verification section holds placeholder \{\{builder_report\}\}/,
    ],
    [
      'a summary before the verification placeholder with no heading',
      '{{summary}}\n\n{{verification}}',
      /^line 1: verification section holds placeholder \{\{summary\}\}/,
    ],
    [
      'a verification heading with no placeholder',
      '## Verification',
      /^line 1: verification heading must hold/,
    ],
  ])('refuses %s', (_, template, message) => {
    expect(templateProblemsOf(template)).toEqual(
      expect.arrayContaining([expect.stringMatching(message)]),
    );
  });

  it('names each bad placeholder inside a refused collapsed block', () => {
    const template =
      '<details>\n<summary>Stations</summary>\n{{statoins}}\n{{sumary\n</details>';

    expect(templateProblemsOf(template)).toEqual([
      expect.stringMatching(/^line 1: collapsed block must be <details>/),
      'line 3: unknown placeholder {{statoins}}',
      expect.stringMatching(/^line 4: malformed placeholder/),
    ]);
  });
});

describe('inserted values', () => {
  it('keeps blank lines inside an inserted value', () => {
    const text = renderPrTemplate(
      '## Changes\n\n{{changes}}\n\n## Decision\n\n{{decision}}',
      {
        changes: '```\na\n\n\n\nb\n```',
        decision: 'x',
      },
    );

    expect(text).toBe('## Changes\n\n```\na\n\n\n\nb\n```\n\n## Decision\n\nx');
  });

  it('collapses extra blank lines between template items', () => {
    const text = renderPrTemplate('## Summary\n\n\n\n{{summary}}', {
      summary: 'x',
    });

    expect(text).toBe('## Summary\n\nx');
  });
});
