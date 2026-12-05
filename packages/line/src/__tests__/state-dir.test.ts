import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { stateDirOf } from '../state-dir.ts';

const HOME = join('/home', 'dev');
const RUNTIME = join('/run', 'user', '1000');

describe('state folder', () => {
  it('sits in the runtime folder when XDG_RUNTIME_DIR is set', () => {
    const dir = stateDirOf('/work/shop', { XDG_RUNTIME_DIR: RUNTIME }, HOME);

    expect(dirname(dirname(dir))).toBe(RUNTIME);
  });

  it('falls back to the home state folder without a runtime folder', () => {
    const dir = stateDirOf('/work/shop', {}, HOME);

    expect(dirname(dirname(dir))).toBe(join(HOME, '.local', 'state'));
  });

  it('ignores a relative runtime folder', () => {
    const dir = stateDirOf('/work/shop', { XDG_RUNTIME_DIR: 'run/user' }, HOME);

    expect(dirname(dirname(dir))).toBe(join(HOME, '.local', 'state'));
  });

  it('gives each repo its own stable folder', () => {
    const env = { XDG_RUNTIME_DIR: RUNTIME };
    const shop = stateDirOf('/work/shop', env, HOME);

    expect(stateDirOf('/work/shop', env, HOME)).toBe(shop);
    expect(stateDirOf('/work/billing', env, HOME)).not.toBe(shop);
  });

  it('is never inside the repo', () => {
    const repo = join('/work', 'shop');
    const dir = stateDirOf(repo, { XDG_RUNTIME_DIR: RUNTIME }, HOME);

    expect(dir.startsWith(repo)).toBe(false);
  });
});
