import { describe, expect, it } from 'vitest';
import {
  ADDR_FILE,
  DB_NAME_ENV,
  PORT_BASE_ENV,
  SLOT_ENV,
  dbNameOf,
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

  it('derives SQL-safe db names per project and slot with genba fallback', () => {
    expect(SLOT_ENV).toBe('GENBA_SLOT');
    expect(PORT_BASE_ENV).toBe('GENBA_PORT_BASE');
    expect(DB_NAME_ENV).toBe('GENBA_DB_NAME');
    expect(dbNameOf('My-App 2.0!', 0)).toBe('my_app_2_0_slot_0');
    expect(dbNameOf('__Foo---Bar__', 2)).toBe('foo_bar_slot_2');
    expect(dbNameOf('!!!', 1)).toBe('genba_slot_1');
    expect(dbNameOf('', 0)).toBe('genba_slot_0');
  });
});
