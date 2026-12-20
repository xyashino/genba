import { describe, expect, it } from 'vitest';
import {
  ADDR_FILE,
  isEscapingPath,
  portOf,
  toPosixPath,
} from '../runtime-paths.ts';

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

  it('returns null when port env is unset and validates explicit values', () => {
    expect(ADDR_FILE).toBe('addr');
    expect(portOf(undefined)).toBeNull();
    expect(portOf('7072')).toBe(7072);
    expect(() => portOf('0')).toThrow();
    expect(() => portOf('70000')).toThrow();
    expect(() => portOf('abc')).toThrow();
  });
});
