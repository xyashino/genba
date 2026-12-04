import { spawn } from 'node:child_process';
import { childEnvOf } from '../process/child-env.ts';

const PROBE_TIMEOUT_MS = 10_000;

export const runProbe = (
  binary: string,
  args: readonly string[],
): Promise<string | null> =>
  new Promise((resolve) => {
    const child = spawn(binary, args, {
      env: childEnvOf({}),
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: PROBE_TIMEOUT_MS,
      windowsHide: true,
    });
    let stdout = '';
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      stdout += chunk;
    });
    child.once('error', () => resolve(null));
    child.once('close', (code) => resolve(code === 0 ? stdout : null));
  });
