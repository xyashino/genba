import { describe, expect, expectTypeOf, it } from 'vitest';
import type { InteractiveLaunchSpec } from '@repo/runners/runner.port';
import {
  BUILTIN_ROLES,
  compileHerdrTemplate,
  parseHerdrTemplateMeta,
  parseRole,
  sanitizeTemplateName,
  type HerdrTemplateGuidance,
  type HerdrTemplateInput,
  type HerdrTemplateMeta,
  type HerdrTemplateOutput,
} from '../probes.ts';

const LAUNCH: InteractiveLaunchSpec = {
  command: 'claude',
  args: ['--model', 'sonnet'],
  shellCommand: 'claude --model sonnet',
};

const parseHeader = (content: string): Record<string, string> => {
  const match = /^---\n([\s\S]*?)\n---/.exec(content);
  if (match === null) throw new Error('missing header fence');
  const entries: Record<string, string> = {};
  for (const line of (match[1] ?? '').split('\n')) {
    const colon = line.indexOf(':');
    if (colon === -1) continue;
    entries[line.slice(0, colon).trim()] = line.slice(colon + 1).trim();
  }
  return entries;
};

describe('herdr-core template compiler', () => {
  it('sanitizes template names for case, separators, and length cap', () => {
    expect(sanitizeTemplateName('My/App', 'Doctor')).toBe('my-app-doctor');
    expect(sanitizeTemplateName('  foo  bar  ', 'build__er')).toBe(
      'foo-bar-build-er',
    );
    expect(sanitizeTemplateName('---acme---', '---qa---')).toBe('acme-qa');

    const capped = sanitizeTemplateName('a'.repeat(70), 'doctor');
    expect(capped.length).toBeLessThanOrEqual(64);
    expect(capped.endsWith('-')).toBe(false);

    expect(() => sanitizeTemplateName('///', '   ')).toThrow(
      'empty after sanitization',
    );
  });

  it('formats literal single-line headers with optional terminal keys and ownership markers', () => {
    const role = parseRole(BUILTIN_ROLES.doctor);
    const input: HerdrTemplateInput = {
      project: 'Genba\nRepo',
      prefix: 'custom/prefix',
      operator: 'doctor',
      role,
      permission: 'read',
      lineName: 'fast\r\nlane',
      launch: {
        ...LAUNCH,
        shellCommand: "claude --model 'sonnet'",
        terminal: {
          ready: 'quiet',
          submit: 'enter',
          stop: 'ctrl-c',
          pasteGapMs: 120,
        },
      },
      guidance: {
        rules: ['.agents/rules/coding.md'],
        skills: ['.agents/skills/evidence/SKILL.md'],
        memoryDir: '.genba/memory',
      },
    };

    const output = compileHerdrTemplate(input);

    expect(output.name).toBe('custom-prefix-doctor');
    expect(output.fileName).toBe('custom-prefix-doctor.md');
    expect(output.content.endsWith('\n')).toBe(true);
    expect(output.content.startsWith('---\n')).toBe(true);

    const header = parseHeader(output.content);
    expect(header['description']).toBe(
      'Genba doctor role for Genba Repo (read, line fast lane)',
    );
    expect(header['command']).toBe("claude --model 'sonnet'");
    expect(header['ready']).toBe('quiet');
    expect(header['submit']).toBe('enter');
    expect(header['stop']).toBe('ctrl-c');
    expect(header['paste_gap_ms']).toBe('120');
    expect(header['generated_by']).toBe('genba');
    expect(header['genba_project']).toBe('genba-repo');
    expect(header['genba_role']).toBe('doctor');
    expect(header['genba_line']).toBe('fast lane');
    expect(header['description']?.includes('\n')).toBe(false);
    expect(header['description']?.startsWith('"')).toBe(false);
  });

  it('omits optional terminal and line headers when not provided', () => {
    const output = compileHerdrTemplate({
      project: 'genba',
      operator: 'doctor',
      role: parseRole(BUILTIN_ROLES.doctor),
      permission: 'read',
      launch: LAUNCH,
      guidance: { rules: [], skills: [] },
    });

    const header = parseHeader(output.content);
    expect(header['description']).toBe('Genba doctor role for genba (read)');
    expect(header['ready']).toBeUndefined();
    expect(header['submit']).toBeUndefined();
    expect(header['stop']).toBeUndefined();
    expect(header['paste_gap_ms']).toBeUndefined();
    expect(header['genba_line']).toBeUndefined();
  });

  it('compiles builtin doctor and builder roles without unrendered placeholders', () => {
    const guidance: HerdrTemplateGuidance = {
      rules: ['.agents/rules/coding.md'],
      skills: ['.agents/skills/evidence/SKILL.md'],
      memoryDir: '.genba/memory',
    };

    const doctor = compileHerdrTemplate({
      project: 'genba',
      operator: 'doctor',
      role: parseRole(BUILTIN_ROLES.doctor),
      permission: 'read',
      launch: LAUNCH,
      guidance,
    });
    const builder = compileHerdrTemplate({
      project: 'genba',
      operator: 'builder',
      role: parseRole(BUILTIN_ROLES.builder),
      permission: 'write',
      launch: LAUNCH,
      guidance,
      checks: ['bun run test', 'bun run lint'],
    });

    for (const out of [doctor, builder]) {
      expect(out.warnings).toEqual([]);
      expect(out.content).not.toMatch(/\{\{[^}]+\}\}/);
      expect(out.content).toContain('## Ad-Hoc Mode');
      expect(out.content).toContain('## Repo Guidance');
      expect(out.content).toContain('- .agents/rules/coding.md');
      expect(out.content).toContain('- .agents/skills/evidence/SKILL.md');
      expect(out.content).toContain('Memory directory: .genba/memory');
      expect(out.content).toContain('ad-hoc mode; do not run genba operator');
    }

    expect(builder.content).toContain('- bun run test');
    expect(builder.content).toContain('- bun run lint');
    expect(doctor.content).toContain(
      'Inspect the current repository diff directly with git.',
    );
    expect(doctor.content).toContain(
      'No pre-run gate output in ad-hoc mode; run repo checks if needed.',
    );
  });

  it('renders identical output on repeated compiles for clean re-sync diffs', () => {
    const input: HerdrTemplateInput = {
      project: 'genba',
      operator: 'builder',
      role: parseRole(BUILTIN_ROLES.builder),
      permission: 'write',
      launch: LAUNCH,
      guidance: { rules: ['rules/a.md'], skills: ['skills/b/SKILL.md'] },
      checks: ['bun run check-types'],
    };

    expect(compileHerdrTemplate(input)).toEqual(compileHerdrTemplate(input));
  });

  it('compiles a custom role extending builtin:doctor with merged body and extra inputs', () => {
    const customMarkdown = `---
id: reviewer
stage: runtime
extends: builtin:doctor
rules: [coding]
input:
  customNote: string
---
## Team Notes
Always verify API compatibility. {{customNote}}
`;
    const role = parseRole(customMarkdown, BUILTIN_ROLES);
    const output = compileHerdrTemplate({
      project: 'genba',
      operator: 'reviewer',
      role,
      permission: 'read',
      launch: LAUNCH,
      guidance: { rules: ['.agents/rules/coding.md'], skills: [] },
    });

    expect(output.warnings).toEqual([]);
    expect(output.content).not.toMatch(/\{\{[^}]+\}\}/);
    expect(output.content).toContain('# Role: Doctor');
    expect(output.content).toContain('## Team Notes');
    expect(output.content).toContain(
      'Always verify API compatibility. See the task appended below.',
    );
  });

  it('distinguishes genba-managed, hand-written, and non-template markdown', () => {
    const managed = compileHerdrTemplate({
      project: 'Genba App',
      operator: 'doctor',
      role: parseRole(BUILTIN_ROLES.doctor),
      permission: 'read',
      lineName: 'default',
      launch: LAUNCH,
      guidance: { rules: [], skills: [] },
    });

    expect(parseHerdrTemplateMeta(managed.content)).toEqual({
      generatedBy: 'genba',
      project: 'genba-app',
      role: 'doctor',
      line: 'default',
    });

    const userTemplate = [
      '---',
      'description: Hand written helper',
      'command: claude',
      '---',
      '',
      'Help the user.',
    ].join('\n');
    const userMeta = parseHerdrTemplateMeta(userTemplate);
    expect(userMeta).not.toBeNull();
    expect(userMeta?.generatedBy).toBeUndefined();

    expect(
      parseHerdrTemplateMeta('# Plain markdown\nNo header here.'),
    ).toBeNull();
    expect(parseHerdrTemplateMeta('---\ncommand: claude\n')).toBeNull();
    expect(parseHerdrTemplateMeta('---\n---\nEmpty header')).toEqual({});
  });

  it('exports strict public TypeScript types from probes', () => {
    expectTypeOf(
      compileHerdrTemplate,
    ).returns.toEqualTypeOf<HerdrTemplateOutput>();
    expectTypeOf(
      parseHerdrTemplateMeta,
    ).returns.toEqualTypeOf<HerdrTemplateMeta | null>();
    expectTypeOf(sanitizeTemplateName).returns.toEqualTypeOf<string>();
  });
});
