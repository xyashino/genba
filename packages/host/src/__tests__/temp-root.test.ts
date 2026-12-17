import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';

const RUN = fileURLToPath(
  new URL('./support/temp-root-run.ts', import.meta.url),
);

const startRun = () =>
  new Promise<{ child: ChildProcess; root: string; worker: number }>(
    (resolve) => {
      const child = spawn(process.execPath, [RUN], {
        stdio: ['ignore', 'pipe', 'inherit'],
      });
      child.stdout!.once('data', (chunk: Buffer) => {
        resolve({ child, ...JSON.parse(chunk.toString()) });
      });
    },
  );

const exited = (child: ChildProcess) =>
  new Promise<NodeJS.Signals | number | null>((resolve) => {
    child.once('exit', (code, signal) => resolve(signal ?? code));
  });

describe.skipIf(process.platform === 'win32')('a terminated test run', () => {
  it.each(['SIGINT', 'SIGTERM'] as const)(
    'removes its temp root and the processes started in it on %s',
    async (signal) => {
      const run = await startRun();

      run.child.kill(signal);

      expect(await exited(run.child)).not.toBe(0);
      expect(existsSync(run.root)).toBe(false);
      await vi.waitFor(() =>
        expect(() => process.kill(run.worker, 0)).toThrow(),
      );
    },
  );
});
