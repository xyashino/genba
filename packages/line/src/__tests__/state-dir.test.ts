import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { stateDirOf } from '../state-dir.ts';

const HOME = join('/home', 'dev');
const STATE_HOME = join('/var', 'lib', 'dev-state');
const RUNTIME = join('/run', 'user', '1000');

describe('state folder', () => {
  it('sits in XDG_STATE_HOME when set to an absolute path', () => {
    const dir = stateDirOf('/work/shop', { XDG_STATE_HOME: STATE_HOME }, HOME);

    expect(dirname(dirname(dir))).toBe(STATE_HOME);
  });

  it('falls back to ~/.local/state without XDG_STATE_HOME', () => {
    const dir = stateDirOf('/work/shop', {}, HOME);

    expect(dirname(dirname(dir))).toBe(join(HOME, '.local', 'state'));
  });

  it('ignores XDG_RUNTIME_DIR so SSH logout never orphans a running daemon', () => {
    const dir = stateDirOf('/work/shop', { XDG_RUNTIME_DIR: RUNTIME }, HOME);

    expect(dirname(dirname(dir))).toBe(join(HOME, '.local', 'state'));
  });

  it('ignores a relative XDG_STATE_HOME', () => {
    const dir = stateDirOf('/work/shop', { XDG_STATE_HOME: 'rel/state' }, HOME);

    expect(dirname(dirname(dir))).toBe(join(HOME, '.local', 'state'));
  });

  it('gives each repo its own stable folder', () => {
    const env = { XDG_STATE_HOME: STATE_HOME };
    const shop = stateDirOf('/work/shop', env, HOME);

    expect(stateDirOf('/work/shop', env, HOME)).toBe(shop);
    expect(stateDirOf('/work/billing', env, HOME)).not.toBe(shop);
  });

  it('is never inside the repo', () => {
    const repo = join('/work', 'shop');
    const dir = stateDirOf(repo, { XDG_STATE_HOME: STATE_HOME }, HOME);

    expect(dir.startsWith(repo)).toBe(false);
  });
});
