import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { tempDir } from '@repo/cell/__tests__/support/stub-bin';
import { createGitAdapter } from '@repo/cell/probes';
import { createNodeFs } from '@repo/host/fs/node-fs';
import { createProcessAdapter } from '@repo/host/process/spawn';
import { runDoctor } from '../cli/commands/doctor.ts';
import type { CliDeps } from '../cli/context.ts';

const ENTRY = fileURLToPath(new URL('../bin.ts', import.meta.url));
const BUILD_MS = 60_000;

const work = tempDir('doctor');
const repo = join(work, 'genba');
const binary = join(work, 'genba-bin');

type CheckRow = { name: string; level: string; detail: string };

const runGit = (dir: string, ...args: string[]): string =>
  execFileSync('git', args, { cwd: dir, stdio: 'pipe' }).toString().trim();

const git = (...args: string[]): string => runGit(repo, ...args);

const commit = (path: string): void => {
  mkdirSync(join(repo, path, '..'), { recursive: true });
  writeFileSync(join(repo, path), `${path}\n`);
  git('add', '--all');
  git('commit', '-m', path);
};

const binaryCheck = () => {
  const { stdout } = spawnSync(binary, ['doctor', '--json'], {
    cwd: repo,
    env: { ...process.env, GENBA_PORT: '1' },
  });
  return (
    JSON.parse(stdout.toString()) as {
      name: string;
      level: string;
      detail: string;
    }[]
  ).find((check) => check.name === 'binary');
};

const writeFile = (dir: string, path: string, text: string): void => {
  mkdirSync(join(dir, path, '..'), { recursive: true });
  writeFileSync(join(dir, path), text);
};

const memoryRepo = (
  memory: { enabled?: boolean; dir?: string; autoUpdate?: boolean } = {},
): string => {
  const dir = mkdtempSync(join(work, 'repo-'));
  runGit(dir, 'init', '-b', 'main');
  runGit(dir, 'config', 'user.name', 'genba test');
  runGit(dir, 'config', 'user.email', 'genba-test@example.invalid');
  writeFile(
    dir,
    '.genba/config.json',
    JSON.stringify({
      project: 'demo',
      ...(Object.keys(memory).length > 0 ? { memory } : {}),
    }),
  );
  return dir;
};

const depsOf = (
  cwd: string,
  outputs: string[],
  overrides: Partial<CliDeps> = {},
): CliDeps => {
  const processes = createProcessAdapter();
  return {
    cwd,
    port: 1,
    selfCommand: ['genba'],
    version: '0.1.0',
    buildCommit: null,
    sourceDir: null,
    binaryPath: process.execPath,
    fs: createNodeFs(),
    readTextIfPresent: () => undefined,
    git: createGitAdapter(processes),
    process: processes,
    catalog: {} as CliDeps['catalog'],
    forgeOf: () => ({}) as ReturnType<CliDeps['forgeOf']>,
    out: (text) => outputs.push(text),
    err: () => undefined,
    ...overrides,
  };
};

const doctorChecksOf = async (
  dir: string,
  overrides: Partial<CliDeps> = {},
): Promise<CheckRow[]> => {
  const outputs: string[] = [];
  await runDoctor(depsOf(dir, outputs, overrides), { json: true });
  return JSON.parse(outputs[0] ?? '[]') as CheckRow[];
};

const checkOf = (checks: CheckRow[], name: string): CheckRow | undefined =>
  checks.find((check) => check.name === name);

const commitWithAllDigitShortSha = (dir: string, path: string): string => {
  for (let attempt = 0; attempt < 1000; attempt += 1) {
    writeFile(dir, path, `export const v = ${attempt};\n`);
    runGit(dir, 'add', '--all');
    runGit(dir, 'commit', '-m', `feat: attempt ${attempt}`);
    const sha = runGit(dir, 'rev-parse', '--short=7', 'HEAD');
    if (/^\d+$/.test(sha)) return sha;
  }
  throw new Error('no all-digit short sha found');
};

describe('doctor in the genba repo', () => {
  beforeAll(() => {
    mkdirSync(repo);
    git('init', '-b', 'main');
    git('config', 'user.name', 'genba test');
    git('config', 'user.email', 'genba-test@example.invalid');
    commit('apps/genba/src/bin.ts');
    execFileSync(process.execPath, [
      ...['build', '--compile', '--define'],
      `GENBA_BUILD_COMMIT="${git('rev-parse', 'HEAD')}"`,
      ...[ENTRY, '--outfile', binary],
    ]);
  }, BUILD_MS);

  it('accepts a binary when only docs and tests changed since its build', () => {
    commit('docs/notes.md');
    commit('packages/line/src/__tests__/line.test.ts');

    const check = binaryCheck();

    expect(check?.level).toBe('ok');
  });

  it('warns that the binary is stale once its sources change', () => {
    commit('packages/line/src/line.ts');

    const check = binaryCheck();

    expect(check).toMatchObject({
      level: 'warn',
      detail: expect.stringContaining('bun run build'),
    });
  });
});

describe('doctor memory checks', () => {
  it('reports no memory pages when the repo has no memory yet', async () => {
    const dir = memoryRepo();

    const checks = await doctorChecksOf(dir);

    expect(checkOf(checks, 'memory')).toEqual({
      name: 'memory',
      level: 'ok',
      detail: 'no memory pages',
    });
  });

  it('passes memory whose relative links all resolve', async () => {
    const dir = memoryRepo();
    writeFile(
      dir,
      '.genba/memory/knowledge/index.md',
      '---\ntitle: Index\nsummary: Map\nsources: [.genba/config.json]\n---\n[Feature](./feature.md)\n',
    );
    writeFile(
      dir,
      '.genba/memory/knowledge/feature.md',
      '---\ntitle: Feature\nsummary: Map\nsources: [.genba/config.json]\n---\n# Feature\n',
    );

    const checks = await doctorChecksOf(dir);

    expect(checkOf(checks, 'memory')).toMatchObject({
      level: 'ok',
      detail: '2 pages',
    });
  });

  it('passes a relative link to a non-markdown file in memory', async () => {
    const dir = memoryRepo();
    writeFile(dir, '.genba/memory/knowledge/diagram.svg', '<svg></svg>\n');
    writeFile(
      dir,
      '.genba/memory/knowledge/index.md',
      '---\ntitle: Index\nsummary: Map\nsources: [.genba/config.json]\n---\n[Diagram](./diagram.svg)\n',
    );

    const checks = await doctorChecksOf(dir);

    expect(checkOf(checks, 'memory')).toMatchObject({ level: 'ok' });
  });

  it('fails the memory check on a broken relative link', async () => {
    const dir = memoryRepo();
    writeFile(
      dir,
      '.genba/memory/knowledge/index.md',
      '---\ntitle: Index\nsummary: Map\nsources: [.genba/config.json]\n---\n[Gone](./missing.md)\n',
    );

    const checks = await doctorChecksOf(dir);

    expect(checkOf(checks, 'memory')).toMatchObject({
      level: 'fail',
      detail: expect.stringContaining(
        'broken memory link "./missing.md" in .genba/memory/knowledge/index.md',
      ),
    });
  });

  it('warns with the page path when its covered paths changed since verifiedAt', async () => {
    const dir = memoryRepo();
    writeFile(dir, 'src/feature.ts', 'export const v = 1;\n');
    runGit(dir, 'add', '--all');
    runGit(dir, 'commit', '-m', 'feat: first');
    const verifiedAt = runGit(dir, 'rev-parse', 'HEAD');
    writeFile(dir, 'src/feature.ts', 'export const v = 2;\n');
    runGit(dir, 'add', '--all');
    runGit(dir, 'commit', '-m', 'feat: second');
    writeFile(
      dir,
      '.genba/memory/knowledge/feature.md',
      `---\ntitle: Feature\nsummary: Map\nsources: [.genba/config.json]\npaths:\n  - src/feature.ts\nverifiedAt: ${verifiedAt}\n---\n# Feature\n`,
    );

    const checks = await doctorChecksOf(dir);

    expect(checkOf(checks, 'memory')).toMatchObject({
      level: 'warn',
      detail: expect.stringContaining('.genba/memory/knowledge/feature.md'),
    });
  });

  it('warns when paths changed since an all-digit short verifiedAt', async () => {
    const dir = memoryRepo();
    const verifiedAt = commitWithAllDigitShortSha(dir, 'src/feature.ts');
    writeFile(dir, 'src/feature.ts', 'export const v = "changed";\n');
    runGit(dir, 'add', '--all');
    runGit(dir, 'commit', '-m', 'feat: second');
    writeFile(
      dir,
      '.genba/memory/knowledge/feature.md',
      `---\ntitle: Feature\nsummary: Map\nsources: [.genba/config.json]\npaths:\n  - src/feature.ts\nverifiedAt: ${verifiedAt}\n---\n# Feature\n`,
    );

    const checks = await doctorChecksOf(dir);

    expect(checkOf(checks, 'memory')).toMatchObject({
      level: 'warn',
      detail: expect.stringContaining('.genba/memory/knowledge/feature.md'),
    });
  });

  it('does not flag a page whose verifiedAt is not a commit in this repo', async () => {
    const dir = memoryRepo();
    writeFile(dir, 'src/feature.ts', 'export const v = 1;\n');
    runGit(dir, 'add', '--all');
    runGit(dir, 'commit', '-m', 'feat: first');
    writeFile(
      dir,
      '.genba/memory/knowledge/feature.md',
      `---\ntitle: Feature\nsummary: Map\nsources: [.genba/config.json]\npaths:\n  - src/feature.ts\nverifiedAt: ${'0'.repeat(40)}\n---\n# Feature\n`,
    );

    const checks = await doctorChecksOf(dir);

    expect(checkOf(checks, 'memory')).toEqual({
      name: 'memory',
      level: 'ok',
      detail: '1 pages',
    });
  });

  it('never hands a verifiedAt option to git', async () => {
    const dir = memoryRepo();
    writeFile(dir, 'src/feature.ts', 'export const v = 1;\n');
    runGit(dir, 'add', '--all');
    runGit(dir, 'commit', '-m', 'feat: first');
    writeFile(dir, 'src/feature.ts', 'export const v = 2;\n');
    runGit(dir, 'add', '--all');
    runGit(dir, 'commit', '-m', 'feat: second');
    const target = join(dir, 'pwned.txt');
    writeFile(
      dir,
      '.genba/memory/knowledge/feature.md',
      `---\ntitle: Feature\nsummary: Map\nsources: [.genba/config.json]\npaths:\n  - src/feature.ts\nverifiedAt: --output=${target}\n---\n# Feature\n`,
    );

    const checks = await doctorChecksOf(dir);

    expect(existsSync(`${target}..HEAD`)).toBe(false);
    expect(checkOf(checks, 'memory')).toMatchObject({ level: 'ok' });
  });

  it('prints memory row in plain text', async () => {
    const dir = memoryRepo();
    writeFile(
      dir,
      '.genba/memory/knowledge/index.md',
      '---\ntitle: Index\nsummary: Map\nsources: [.genba/config.json]\n---\n# Index\n',
    );
    const outputs: string[] = [];

    await runDoctor(depsOf(dir, outputs), { json: false });

    expect(outputs[0]?.split('\n')).toEqual(
      expect.arrayContaining([expect.stringMatching(/^ok {3}memory: /)]),
    );
  });

  it('skips memory validation when memory is disabled in config', async () => {
    const dir = memoryRepo({ enabled: false });
    writeFile(dir, '.genba/memory/knowledge/broken.md', '# No frontmatter\n');

    const checks = await doctorChecksOf(dir);

    expect(checkOf(checks, 'memory')).toEqual({
      name: 'memory',
      level: 'ok',
      detail: 'disabled',
    });
  });

  it('reports CLI version and warns when configVersion is missing', async () => {
    const dir = memoryRepo();

    const checks = await doctorChecksOf(dir, {
      version: '0.1.0',
      buildCommit: '1234567abcdef',
    });

    expect(checkOf(checks, 'version')).toEqual({
      name: 'version',
      level: 'ok',
      detail: '0.1.0 (1234567)',
    });
    expect(checkOf(checks, 'config')).toMatchObject({
      level: 'warn',
      detail: expect.stringContaining('genba config migrate'),
    });
  });

  it('reports ok config check when configVersion matches latest', async () => {
    const dir = memoryRepo();
    writeFile(
      dir,
      '.genba/config.json',
      JSON.stringify({ configVersion: 1, project: 'demo' }),
    );

    const checks = await doctorChecksOf(dir);

    expect(checkOf(checks, 'config')).toEqual({
      name: 'config',
      level: 'ok',
      detail: 'demo (configVersion 1)',
    });
  });

  it('always checks hc server status even when herdr is omitted', async () => {
    const dir = memoryRepo();
    writeFile(
      dir,
      '.genba/config.json',
      JSON.stringify({ configVersion: 1, project: 'demo' }),
    );
    const baseProcess = createProcessAdapter();
    const okChecks = await doctorChecksOf(dir, {
      process: {
        ...baseProcess,
        run: async (command, args, cwd, env) =>
          command === 'hc' && args[0] === 'server'
            ? {
                exitCode: 0,
                stdout: JSON.stringify({
                  core: { id: 'core-1', name: 'local' },
                  pid: 1234,
                }),
                stderr: '',
              }
            : baseProcess.run(command, args, cwd, env),
      },
    });
    const failChecks = await doctorChecksOf(dir, {
      process: {
        ...baseProcess,
        run: async (command, args, cwd, env) =>
          command === 'hc' && args[0] === 'server'
            ? { exitCode: 1, stdout: '', stderr: 'not running' }
            : baseProcess.run(command, args, cwd, env),
      },
    });

    expect(checkOf(okChecks, 'herdr')).toEqual({
      name: 'herdr',
      level: 'ok',
      detail: 'server running',
    });
    expect(checkOf(failChecks, 'herdr')).toEqual({
      name: 'herdr',
      level: 'fail',
      detail: 'herdr-core server is not running (run `hc server start`)',
    });
  });

  it('warns with loginctl command when hc stops on logout', async () => {
    const dir = memoryRepo();
    writeFile(
      dir,
      '.genba/config.json',
      JSON.stringify({ configVersion: 1, project: 'demo' }),
    );
    const baseProcess = createProcessAdapter();
    const runWith = (payload: Record<string, unknown>) =>
      doctorChecksOf(dir, {
        process: {
          ...baseProcess,
          run: async (command, args, cwd, env) =>
            command === 'hc' && args[0] === 'server'
              ? { exitCode: 0, stdout: JSON.stringify(payload), stderr: '' }
              : baseProcess.run(command, args, cwd, env),
        },
      });

    const withUser = await runWith({
      core: { id: 'core-1', name: 'local' },
      pid: 1234,
      keeps_running_after_logout: false,
      logout_linger_user: 'alice',
    });
    const withoutUser = await runWith({
      core: { id: 'core-1', name: 'local' },
      pid: 1234,
      keeps_running_after_logout: false,
      logout_linger_user: null,
    });
    const lingerOn = await runWith({
      core: { id: 'core-1', name: 'local' },
      pid: 1234,
      keeps_running_after_logout: true,
      logout_linger_user: 'alice',
    });
    const lingerNull = await runWith({
      core: { id: 'core-1', name: 'local' },
      pid: 1234,
      keeps_running_after_logout: null,
      logout_linger_user: null,
    });

    expect(checkOf(withUser, 'herdr')).toEqual({
      name: 'herdr',
      level: 'warn',
      detail:
        'server running, but stops on logout (run `sudo loginctl enable-linger -- alice`)',
    });
    expect(checkOf(withoutUser, 'herdr')).toEqual({
      name: 'herdr',
      level: 'warn',
      detail:
        'server running, but stops on logout (run `sudo loginctl enable-linger -- <user>`)',
    });
    expect(checkOf(lingerOn, 'herdr')).toEqual({
      name: 'herdr',
      level: 'ok',
      detail: 'server running',
    });
    expect(checkOf(lingerNull, 'herdr')).toEqual({
      name: 'herdr',
      level: 'ok',
      detail: 'server running',
    });
  });
});
