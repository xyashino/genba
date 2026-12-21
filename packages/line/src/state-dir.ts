import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';

const APP_DIR = 'genba';
const HASH_LENGTH = 16;

type Env = Readonly<Record<string, string | undefined>>;

const baseDirOf = (env: Env, home: string): string => {
  const stateHome = env['XDG_STATE_HOME'];
  return stateHome !== undefined && isAbsolute(stateHome)
    ? stateHome
    : join(home, '.local', 'state');
};

/** A user-private folder per repo, outside the repo tree, so an agent's worktree cannot reach it. */
export const stateDirOf = (
  repoRoot: string,
  env: Env = process.env,
  home: string = homedir(),
): string => {
  const digest = createHash('sha256')
    .update(repoRoot)
    .digest('hex')
    .slice(0, HASH_LENGTH);
  return join(baseDirOf(env, home), APP_DIR, digest);
};
