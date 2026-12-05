import { chmodSync, mkdirSync } from 'node:fs';

const DIR_MODE = 0o700;

// umask can strip bits from the mode given at create time, so chmod follows mkdir.
export const ensurePrivateDir = (dir: string): void => {
  mkdirSync(dir, { recursive: true, mode: DIR_MODE });
  chmodSync(dir, DIR_MODE);
};
