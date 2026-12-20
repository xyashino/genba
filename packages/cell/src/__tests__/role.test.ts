import { describe, expect, it } from 'vitest';
import {
  guidanceOf,
  parseRole,
  renderRole,
  validateRoleGuards,
} from '../domain/role.ts';

const BUILDER = `---
id: builder
stage: runtime
rules: ['*']
skills: ['*']
input:
  order: string
  checks: string
  feedback: string
  operatorCommand: string
outputs:
  report:
    file: report.md
  commit:
    file: commit.txt
    format: conventional
guards:
  requireDiff: true
---
You implement the work order alone.

## Work Order
{{order}}
`;

const DOCTOR = `---
id: doctor
stage: runtime
rules: ['*']
skills: ['*']
input:
  order: string
  diff: string
  gateOutput: string
  operatorCommand: string
outputs:
  audit:
    file: audit.md
---
Audit the work order.
`;

describe('Role contracts and live guards', () => {
  it('resolves wildcards, globs, and exact names while rejecting path traversal', () => {
    const planner = parseRole(
      "---\nid: planner\nstage: runtime\nrules: ['*']\nskills: ['*']\n---\nbody\n",
    );

    expect(
      guidanceOf(planner, { rules: 'docs/rules', skills: '.agents/skills' }),
    ).toEqual({
      rules: [{ kind: 'glob', baseDir: 'docs/rules', pattern: '**' }],
      skills: [
        { kind: 'glob', baseDir: '.agents/skills', pattern: '*/SKILL.md' },
      ],
    });

    const custom = parseRole(
      '---\nid: custom\nstage: runtime\nrules: [coding/**, git]\nskills: [evidence]\n---\nbody\n',
    );
    expect(
      guidanceOf(custom, { rules: 'docs/rules', skills: '.agents/skills' }),
    ).toEqual({
      rules: [
        { kind: 'glob', baseDir: 'docs/rules', pattern: 'coding/**' },
        { kind: 'exact', candidates: ['docs/rules/git', 'docs/rules/git.md'] },
      ],
      skills: [
        { kind: 'exact', candidates: ['.agents/skills/evidence/SKILL.md'] },
      ],
    });

    expect(() =>
      parseRole('---\nid: x\nstage: runtime\nrules: [../secrets]\n---\nbody\n'),
    ).toThrow('inside the rules folder');
  });

  it('rejects Windows drive, UNC and backslash traversal rules', () => {
    for (const rule of ['C:\\secret', '\\\\server\\share', '..\\secret']) {
      expect(() =>
        parseRole(
          `---\nid: x\nstage: runtime\nrules: ["${rule.replaceAll('\\', '\\\\')}"]\n---\nbody\n`,
        ),
      ).toThrow('inside the rules folder');
    }
  });

  it('inherits inputs, outputs, guards, and body when extending a builtin role', () => {
    const extended = parseRole(
      '---\nid: builder\nstage: runtime\nextends: builtin:builder\nrules: [go-style]\n---\n\n## Repo Notes\nRun go test ./...\n',
      { builder: BUILDER },
    );

    expect(extended.config.rules).toEqual(['go-style']);
    expect(extended.config.skills).toEqual(['*']);
    expect(extended.config.guards.requireDiff).toBe(true);
    expect(Object.keys(extended.config.outputs)).toEqual(['report', 'commit']);

    const rendered = renderRole(extended, {
      order: 'Add handler',
      checks: 'go test ./...',
      feedback: 'None',
      operatorCommand: 'genba operator',
    });
    expect(rendered).toContain('You implement the work order alone.');
    expect(rendered).toContain('Run go test ./...');

    expect(() =>
      parseRole('---\nid: x\nstage: runtime\nextends: builtin:ghost\n---\n', {
        builder: BUILDER,
      }),
    ).toThrow('unknown "builtin:ghost"');
  });

  it('enforces requireDiff, forbidPaths, and conventional commit format', () => {
    const builder = parseRole(BUILDER);

    const violations = validateRoleGuards(
      builder,
      {
        changedPaths: [],
        orderPaths: [],
        outputs: {
          'report.md': '## Changes\n- Added endpoint\n',
          'commit.txt': 'bad subject line\n',
        },
      },
      'write',
    );
    expect(violations).toEqual([
      'role "builder" requires repository changes but diff is empty',
      'output "commit.txt" first line must be conventional "type(scope): title"',
    ]);

    const clean = validateRoleGuards(
      builder,
      {
        changedPaths: [],
        orderPaths: ['src/health.ts'],
        outputs: {
          'report.md':
            '## Changes\n- Added health\n## Checks\n- ci:verify passed\n',
          'commit.txt':
            'feat(api): add health endpoint\n\n- Add /health route\n',
        },
      },
      'write',
    );
    expect(clean).toEqual([]);
  });

  it('rejects repository modifications from read-only roles', () => {
    const doctor = parseRole(DOCTOR);

    const violations = validateRoleGuards(
      doctor,
      {
        changedPaths: ['src/app.ts'],
        orderPaths: [],
        outputs: {
          'audit.md': '## Verdict\nPass\n## Findings\nNone\n',
        },
      },
      'read',
    );
    expect(violations).toEqual([
      'read-only role "doctor" modified repository files: src/app.ts',
    ]);
  });

  it('requires a heading only when a role asks for one', () => {
    const role = parseRole(
      '---\nid: x\nstage: runtime\noutputs:\n  report:\n    file: report.md\n    requiredHeadings: [Checks]\n---\nbody\n',
    );

    const violations = validateRoleGuards(
      role,
      {
        changedPaths: [],
        orderPaths: [],
        outputs: { 'report.md': '## Changes\n- one\n' },
      },
      'write',
    );

    expect(violations).toEqual([
      'output "report.md" missing required heading "Checks"',
    ]);
  });

  it('blocks changed files that match a forbidPaths glob', () => {
    const role = parseRole(
      '---\nid: x\nstage: runtime\nguards:\n  forbidPaths: ["*.env", "**/*.pem", "secrets/*"]\n---\nbody\n',
    );

    const violations = validateRoleGuards(
      role,
      {
        changedPaths: ['prod.env', 'a/key.pem', 'secrets/x', 'src/app.ts'],
        orderPaths: [],
        outputs: {},
      },
      'write',
    );

    expect(violations).toHaveLength(3);
  });

  it('enforces preserveCommits guard for in-progress rebase and dirty tree and inherits via extends', () => {
    const rebaser = parseRole(
      '---\nid: rebaser\nstage: runtime\noutputs:\n  report:\n    file: report.md\nguards:\n  preserveCommits: true\n---\nbody\n',
    );
    const extended = parseRole(
      '---\nid: rebaser\nstage: runtime\nextends: builtin:rebaser\n---\n',
      {
        rebaser:
          '---\nid: rebaser\nstage: runtime\noutputs:\n  report:\n    file: report.md\nguards:\n  preserveCommits: true\n---\nbody\n',
      },
    );
    expect(extended.config.guards.preserveCommits).toBe(true);

    expect(
      validateRoleGuards(
        rebaser,
        {
          changedPaths: [],
          orderPaths: [],
          outputs: { 'report.md': 'resolved' },
          rebaseInProgress: true,
          isClean: false,
        },
        'write',
      ),
    ).toEqual([
      'role "rebaser" cannot finish while a rebase is still in progress',
      'role "rebaser" requires a clean worktree after rebase',
    ]);

    expect(
      validateRoleGuards(
        rebaser,
        {
          changedPaths: [],
          orderPaths: [],
          outputs: { 'report.md': 'resolved' },
          rebaseInProgress: false,
          isClean: true,
        },
        'write',
      ),
    ).toEqual([]);
  });

  it('parses guards.checks with default 30s timeout and rejects invalid entries', () => {
    const empty = parseRole('---\nid: x\nstage: runtime\n---\nbody\n');
    expect(empty.config.guards.checks).toEqual([]);

    const role = parseRole(
      [
        '---',
        'id: x',
        'stage: runtime',
        'guards:',
        '  checks:',
        '    - exec: "bun run lint"',
        '    - exec: "bun run check-types"',
        '      timeout: 2m',
        '---',
        'body',
      ].join('\n'),
    );
    expect(role.config.guards.checks).toEqual([
      { exec: 'bun run lint', timeoutMs: 30_000 },
      { exec: 'bun run check-types', timeoutMs: 120_000 },
    ]);

    expect(() =>
      parseRole(
        '---\nid: x\nstage: runtime\nguards:\n  checks:\n    - exec: ""\n---\nbody\n',
      ),
    ).toThrow();
    expect(() =>
      parseRole(
        '---\nid: x\nstage: runtime\nguards:\n  checks:\n    - exec: "   "\n---\nbody\n',
      ),
    ).toThrow();
    expect(() =>
      parseRole(
        '---\nid: x\nstage: runtime\nguards:\n  checks:\n    - exec: "echo ok"\n      timeout: 0s\n---\nbody\n',
      ),
    ).toThrow('use a duration');
    expect(() =>
      parseRole(
        '---\nid: x\nstage: runtime\nguards:\n  checks:\n    - exec: "echo ok"\n      timeout: 10d\n---\nbody\n',
      ),
    ).toThrow('use a duration');
    expect(() =>
      parseRole(
        '---\nid: x\nstage: runtime\nguards:\n  checks:\n    - exec: "echo ok"\n      extra: true\n---\nbody\n',
      ),
    ).toThrow();
  });

  it('inherits guards.checks when omitted and replaces them when specified', () => {
    const base = [
      '---',
      'id: builder',
      'stage: runtime',
      'guards:',
      '  checks:',
      '    - exec: "echo base"',
      '      timeout: 10s',
      '---',
      'body',
    ].join('\n');

    const inherited = parseRole(
      '---\nid: builder\nstage: runtime\nextends: builtin:builder\n---\n',
      { builder: base },
    );
    expect(inherited.config.guards.checks).toEqual([
      { exec: 'echo base', timeoutMs: 10_000 },
    ]);

    const replaced = parseRole(
      [
        '---',
        'id: builder',
        'stage: runtime',
        'extends: builtin:builder',
        'guards:',
        '  checks:',
        '    - exec: "echo child"',
        '---',
      ].join('\n'),
      { builder: base },
    );
    expect(replaced.config.guards.checks).toEqual([
      { exec: 'echo child', timeoutMs: 30_000 },
    ]);

    const cleared = parseRole(
      [
        '---',
        'id: builder',
        'stage: runtime',
        'extends: builtin:builder',
        'guards:',
        '  checks: []',
        '---',
      ].join('\n'),
      { builder: base },
    );
    expect(cleared.config.guards.checks).toEqual([]);
  });
});
