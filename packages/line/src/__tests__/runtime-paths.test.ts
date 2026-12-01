import { describe, expect, it } from 'vitest';
import { isEscapingPath, toPosixPath } from '../runtime-paths.ts';

describe('Runtime path helpers', () => {
  it('renders backslash separators as forward slashes', () => {
    expect(toPosixPath('..\\foo\\report.md')).toBe('../foo/report.md');
    expect(toPosixPath('.cell/build')).toBe('.cell/build');
  });

  it('flags POSIX, drive, UNC and traversal paths whichever separator they use', () => {
    for (const path of [
      '/etc',
      'C:\\foo',
      'c:/foo',
      '\\\\server\\share',
      '../shared',
      '..\\secret',
      'a\\..\\b',
    ]) {
      expect(isEscapingPath(path)).toBe(true);
    }
  });

  it('accepts folders inside the repo', () => {
    for (const path of ['docs/rules', 'docs\\rules', '.agents/skills']) {
      expect(isEscapingPath(path)).toBe(false);
    }
  });
});
