import { describe, expect, it } from 'vitest';
import { isCompiledEntry } from '../process/self.ts';

describe('Compiled entry detection', () => {
  it('recognizes the POSIX virtual root of a compiled binary', () => {
    expect(isCompiledEntry('/$bunfs/root/genba')).toBe(true);
  });

  it('recognizes the Windows virtual root with either separator', () => {
    expect(isCompiledEntry('B:/~BUN/root/genba.exe')).toBe(true);
    expect(isCompiledEntry('B:\\~BUN\\root\\genba.exe')).toBe(true);
    expect(isCompiledEntry('c:\\~bun\\root\\genba.exe')).toBe(true);
  });

  it('treats source entries as not compiled', () => {
    expect(isCompiledEntry('/home/dev/genba/apps/genba/src/bin.ts')).toBe(
      false,
    );
    expect(isCompiledEntry('C:\\dev\\genba\\apps\\genba\\src\\bin.ts')).toBe(
      false,
    );
  });
});
