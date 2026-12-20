import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createNodeFs } from '@repo/host/fs/node-fs';
import { afterEach, describe, expect, it } from 'vitest';
import type { CliDeps } from '../cli/context.ts';
import { runCli } from '../cli/main.ts';
import { timelineReader } from '../cli/services/timeline-reader.ts';
import { EXIT } from '../domain/exit-codes.ts';

const tempDirs: string[] = [];

const makeDeps = (out: string[] = [], err: string[] = []): CliDeps => ({
  cwd: '/tmp',
  port: 7072,
  selfCommand: [],
  buildCommit: null,
  sourceDir: null,
  binaryPath: 'genba',
  fs: createNodeFs(),
  readTextIfPresent: () => undefined,
  git: {} as CliDeps['git'],
  process: {} as CliDeps['process'],
  catalog: {} as CliDeps['catalog'],
  forgeOf: () => {
    throw new Error('unused');
  },
  out: (text) => out.push(text),
  err: (text) => err.push(text),
});

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  }
});

describe('cli router', () => {
  it('prints usage through deps.out on --help', async () => {
    const out: string[] = [];
    const err: string[] = [];

    const code = await runCli(['--help'], makeDeps(out, err));

    expect(code).toBe(EXIT.ok);
    expect(out.join('\n')).toContain('usage: genba <command>');
    expect(out.join('\n')).toContain('rebase [slug|pr]');
    expect(out.join('\n')).toContain('stats [--json]');
    expect(err).toEqual([]);
  });

  it.each([
    ['stop', '--json'],
    ['queue', '--force'],
    ['clean', '--all'],
    ['watch', '--full', '--json'],
    ['watch', '--clear'],
    ['rebase', 'a', 'b'],
    ['rebase', '--unknown'],
    ['stats', 'extra'],
    ['stats', '--unknown'],
  ])('rejects invalid flag combination %s %s', async (...argv) => {
    const out: string[] = [];
    const err: string[] = [];

    const code = await runCli(argv, makeDeps(out, err));

    expect(code).toBe(EXIT.argument);
    expect(err.join('\n')).toContain('usage: genba <command>');
  });
});

describe('timelineReader', () => {
  it('returns empty array when cells directory does not exist', async () => {
    const root = mkdtempSync(join(tmpdir(), 'genba-timeline-missing-'));
    tempDirs.push(root);
    const read = timelineReader(createNodeFs(), root, {});

    await expect(read()).resolves.toEqual([]);
  });
});
