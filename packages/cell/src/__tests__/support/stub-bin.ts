import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const tempDir = (prefix: string): string =>
  mkdtempSync(join(tmpdir(), `genba-${prefix}-`));

export const installStub = (script: string, binary: string): string => {
  const dir = tempDir('bin');
  const source = fileURLToPath(new URL(script, import.meta.url));
  if (process.platform === 'win32') {
    writeFileSync(
      join(dir, `${binary}.cmd`),
      `@echo off\r\n"${process.execPath}" "${source}" ${binary} %*\r\n`,
    );
    return dir;
  }
  const path = join(dir, binary);
  writeFileSync(
    path,
    `#!/bin/sh\nexec "${process.execPath}" "${source}" ${binary} "$@"\n`,
  );
  chmodSync(path, 0o755);
  return dir;
};
