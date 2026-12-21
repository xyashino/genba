import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CLEAR_SCREEN, runPaneSpec } from '../pane-exec.ts';

const PRINT_ENV_AND_CHECK_SPEC = [
  'const fs = require("node:fs");',
  'const out = { env: process.env, specExists: fs.existsSync(process.argv[1]) };',
  'fs.writeFileSync(process.argv[2], JSON.stringify(out));',
].join(' ');

describe('pane-exec', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('returns 127 when spec path is missing or invalid', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pane-exec-'));
    const missing = await runPaneSpec(join(dir, 'missing.json'));
    expect(missing).toBe(127);

    const badSpec = join(dir, 'bad.json');
    const exitFile = join(dir, 'bad.exit');
    writeFileSync(badSpec, JSON.stringify({ exitFile, command: '' }));
    const invalid = await runPaneSpec(badSpec);

    expect(invalid).toBe(127);
    expect(existsSync(badSpec)).toBe(false);
    expect(readFileSync(exitFile, 'utf8')).toBe('127');
  });

  it('unlinks spec before spawning, writes pidFile and exitFile, and isolates env', async () => {
    vi.stubEnv('GITHUB_TOKEN', 'fake-github-token');
    const dir = mkdtempSync(join(tmpdir(), 'pane-exec-'));
    const specPath = join(dir, 'spec.json');
    const pidFile = join(dir, 'run.pid');
    const exitFile = join(dir, 'run.exit');
    const outFile = join(dir, 'out.json');

    writeFileSync(
      specPath,
      JSON.stringify({
        cwd: dir,
        env: { CUSTOM_VAR: 'hello' },
        command: process.execPath,
        args: ['-e', PRINT_ENV_AND_CHECK_SPEC, specPath, outFile],
        pidFile,
        exitFile,
      }),
    );

    const code = await runPaneSpec(specPath);
    const recorded = JSON.parse(readFileSync(outFile, 'utf8')) as {
      env: Record<string, string>;
      specExists: boolean;
    };

    expect(code).toBe(0);
    expect(existsSync(specPath)).toBe(false);
    expect(recorded.specExists).toBe(false);
    expect(recorded.env['CUSTOM_VAR']).toBe('hello');
    expect(recorded.env).not.toHaveProperty('GITHUB_TOKEN');
    expect(readFileSync(pidFile, 'utf8')).toBe(String(process.pid));
    expect(readFileSync(exitFile, 'utf8')).toBe('0');
  });

  it('writes clear sequence before spawning when TTY is true and skips it when false', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pane-exec-clear-'));
    const pidFile = join(dir, 'run.pid');
    const exitFile = join(dir, 'run.exit');
    const outFile = join(dir, 'out.txt');
    const writeSpec = (specPath: string) =>
      writeFileSync(
        specPath,
        JSON.stringify({
          cwd: dir,
          env: {},
          command: process.execPath,
          args: [
            '-e',
            'require("node:fs").writeFileSync(process.argv[1], "child")',
            outFile,
          ],
          pidFile,
          exitFile,
        }),
      );

    const ttyChunks: string[] = [];
    let childExistedDuringClear = true;
    const ttySpec = join(dir, 'tty.json');
    writeSpec(ttySpec);
    const ttyCode = await runPaneSpec(ttySpec, {
      isTTY: true,
      write: (chunk) => {
        childExistedDuringClear = existsSync(outFile);
        ttyChunks.push(chunk);
      },
    });

    expect(ttyCode).toBe(0);
    expect(ttyChunks).toEqual([CLEAR_SCREEN]);
    expect(childExistedDuringClear).toBe(false);
    expect(readFileSync(outFile, 'utf8')).toBe('child');

    const pipeChunks: string[] = [];
    const pipeSpec = join(dir, 'pipe.json');
    writeSpec(pipeSpec);
    const pipeCode = await runPaneSpec(pipeSpec, {
      isTTY: false,
      write: (chunk) => pipeChunks.push(chunk),
    });

    expect(pipeCode).toBe(0);
    expect(pipeChunks).toEqual([]);
  });
});
