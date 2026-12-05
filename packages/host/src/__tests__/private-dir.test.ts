import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ensurePrivateDir } from '../fs/private-dir.ts';
import { writeTextFile } from '../fs/write-text.ts';
import { tempDir } from './support/temp-dir.ts';

const IS_WINDOWS = process.platform === 'win32';
const modeOf = (path: string): number => statSync(path).mode & 0o777;

describe('private state folder', () => {
  it.skipIf(IS_WINDOWS)(
    'keeps the folder owner-only and the token owner-read-write',
    async () => {
      const dir = join(tempDir('private'), 'state');

      ensurePrivateDir(dir);
      await writeTextFile(join(dir, 'cli-token'), 'token', 0o600);

      expect(modeOf(dir)).toBe(0o700);
      expect(modeOf(join(dir, 'cli-token'))).toBe(0o600);
    },
  );

  it('replaces a token left behind by a crashed daemon', async () => {
    const dir = tempDir('private');
    ensurePrivateDir(dir);
    writeFileSync(join(dir, 'cli-token'), 'stale');

    ensurePrivateDir(dir);
    await writeTextFile(join(dir, 'cli-token'), 'fresh', 0o600);

    expect(readFileSync(join(dir, 'cli-token'), 'utf8')).toBe('fresh');
  });
});
