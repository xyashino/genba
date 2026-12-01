import { describe, expect, it } from 'vitest';
import { parseRole } from '../domain/role.ts';
import { operatorCommandOf, promptFooter } from '../runtime/prompt.ts';

describe('Prompt footer', () => {
  it('lists output files with forward slashes even when the station folder has backslashes', () => {
    const footer = promptFooter(
      {
        guidance: { rules: [], skills: [], fallback: [] },
        role: parseRole(
          '---\nid: x\nstage: runtime\noutputs:\n  report:\n    file: report.md\n---\nbody\n',
        ),
        workspace: {
          path: '/repo',
          branch: 'genba/test',
          baseBranch: 'main',
          baseSha: 'abc1234',
        },
        stationDir: '/repo/.cell\\runs',
        operatorCommand: 'genba operator',
        inputs: [],
      },
      ['done'],
    );

    expect(footer).toContain('- `.cell/runs/report.md`');
    expect(footer).not.toContain('\\');
  });
});

describe('Operator command line', () => {
  it('leaves plain POSIX paths unquoted and single-quotes the rest', () => {
    expect(operatorCommandOf(['/usr/bin/genba'], 'linux')).toBe(
      '/usr/bin/genba operator',
    );
    expect(operatorCommandOf(['/opt/my tools/genba'], 'darwin')).toBe(
      "'/opt/my tools/genba' operator",
    );
    expect(operatorCommandOf(["/opt/it's/genba"], 'linux')).toBe(
      "'/opt/it'\\''s/genba' operator",
    );
  });

  it('double-quotes Windows paths that contain spaces and escapes inner quotes', () => {
    expect(
      operatorCommandOf(['C:\\Program Files\\genba\\genba.exe'], 'win32'),
    ).toBe('"C:\\Program Files\\genba\\genba.exe" operator');
    expect(operatorCommandOf(['C:\\my "tools"\\genba.exe'], 'win32')).toBe(
      '"C:\\my \\"tools\\"\\genba.exe" operator',
    );
  });

  it('leaves safe Windows paths unquoted', () => {
    expect(operatorCommandOf(['C:\\bin\\genba.exe'], 'win32')).toBe(
      'C:\\bin\\genba.exe operator',
    );
  });

  it('doubles backslashes before the closing quote of a Windows path', () => {
    expect(operatorCommandOf(['C:\\my dir\\'], 'win32')).toBe(
      '"C:\\my dir\\\\" operator',
    );
  });

  it('doubles backslashes before an escaped inner quote on Windows', () => {
    expect(operatorCommandOf(['C:\\dir\\"x'], 'win32')).toBe(
      '"C:\\dir\\\\\\"x" operator',
    );
  });
});
