import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createGitAdapter } from '@repo/cell/probes';
import { createNodeFs } from '@repo/host/fs/node-fs';
import { createProcessAdapter } from '@repo/host/process/spawn';
import type { RunnerCatalogPort } from '@repo/runners/runner.port';
import {
  herdrTemplatesDirOf,
  runTemplatesList,
  runTemplatesSync,
} from '../cli/commands/templates.ts';
import type {
  TemplatesListResult,
  TemplatesSyncResult,
} from '../cli/commands/templates.ts';
import { runDoctor } from '../cli/commands/doctor.ts';
import type { CliDeps } from '../cli/context.ts';
import type { DoctorCheck } from '../cli/services/doctor-probes.ts';
import { EXIT } from '../domain/exit-codes.ts';

const tempDirs: string[] = [];

const makeTempDir = (prefix: string): string => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
};

const createRepo = (config: Record<string, unknown>): string => {
  const repo = makeTempDir('genba-templates-repo-');
  execFileSync('git', ['init', '-b', 'main'], { cwd: repo, stdio: 'pipe' });
  execFileSync('git', ['config', 'user.name', 'genba test'], {
    cwd: repo,
    stdio: 'pipe',
  });
  execFileSync('git', ['config', 'user.email', 'genba-test@example.invalid'], {
    cwd: repo,
    stdio: 'pipe',
  });
  mkdirSync(join(repo, '.genba', 'lines'), { recursive: true });
  writeFileSync(
    join(repo, '.genba/config.json'),
    `${JSON.stringify(config, null, 2)}\n`,
  );
  return repo;
};

const writeRepoFile = (repo: string, relPath: string, text: string): void => {
  const full = join(repo, relPath);
  mkdirSync(join(full, '..'), { recursive: true });
  writeFileSync(full, text);
};

const baseConfig = () => ({
  project: 'Demo App',
  configVersion: 1,
  operators: {
    builder: {
      profile: 'builder',
      runner: 'claude',
      model: 'sonnet',
      timeout: '30m',
      permission: 'write',
    },
    planner: {
      profile: 'planner',
      runner: 'claude',
      model: 'haiku',
      timeout: '20m',
      permission: 'read',
    },
  },
  mechanic: {
    profile: 'mechanic',
    runner: 'claude',
    model: 'sonnet',
    timeout: '20m',
    permission: 'read',
  },
});

const stubCatalog = (
  options: { installed?: Record<string, boolean>; unsupported?: string[] } = {},
): RunnerCatalogPort => {
  const installed = options.installed ?? {};
  const unsupported = new Set(options.unsupported ?? []);
  return {
    names: () => ['claude', 'codex'],
    isInstalled: async (name) => installed[name] ?? true,
    runtimes: async () => [],
    models: async () => ({ supported: false, models: [] }),
    supportsMode: () => true,
    restrictsReadMode: () => true,
    authEnv: () => [],
    commandLine: () => undefined,
    interactiveLaunch: (name, opts) => {
      if (unsupported.has(name)) return undefined;
      const parts = [name];
      if (opts?.model) parts.push('--model', opts.model);
      if (opts?.permission === 'read') parts.push('--permission-mode', 'plan');
      return {
        command: name,
        args: parts.slice(1),
        shellCommand: parts.join(' '),
        terminal: { ready: 'quiet', submit: '\r' },
      };
    },
    parseOutput: () => undefined,
  };
};

const depsOf = (
  repo: string,
  out: string[],
  overrides: Partial<CliDeps> = {},
): CliDeps => {
  const processes = createProcessAdapter();
  return {
    cwd: repo,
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
    catalog: stubCatalog(),
    forgeOf: () => ({
      checkAuth: async () => false,
      publishPr: async () => {
        throw new Error('unused');
      },
      upsertAndonIssue: async () => {
        throw new Error('unused');
      },
      getPrStatus: async () => {
        throw new Error('unused');
      },
      getPrInfo: async () => {
        throw new Error('unused');
      },
      getPrChecks: async () => {
        throw new Error('unused');
      },
    }),
    out: (text) => out.push(text),
    err: () => undefined,
    ...overrides,
  };
};

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('herdrTemplatesDirOf', () => {
  it('prefers explicit --dir over environment and platform defaults', () => {
    expect(
      herdrTemplatesDirOf({
        dir: '/custom/templates',
        env: { XDG_CONFIG_HOME: '/xdg', APPDATA: 'C:\\AppData' },
        platform: 'win32',
        homeDir: '/home/alice',
      }),
    ).toBe('/custom/templates');
  });

  it('uses XDG_CONFIG_HOME when set on posix and windows', () => {
    expect(
      herdrTemplatesDirOf({
        env: { XDG_CONFIG_HOME: '/xdg/cfg' },
        platform: 'linux',
        homeDir: '/home/alice',
      }),
    ).toBe('/xdg/cfg/herdr-core/templates');
    expect(
      herdrTemplatesDirOf({
        env: { XDG_CONFIG_HOME: 'C:\\xdg', APPDATA: 'C:\\AppData' },
        platform: 'win32',
        homeDir: 'C:\\Users\\alice',
      }),
    ).toBe('C:\\xdg\\herdr-core\\templates');
  });

  it('falls back to APPDATA on win32 and ~/.config on posix', () => {
    expect(
      herdrTemplatesDirOf({
        env: { APPDATA: 'C:\\Users\\alice\\AppData\\Roaming' },
        platform: 'win32',
        homeDir: 'C:\\Users\\alice',
      }),
    ).toBe('C:\\Users\\alice\\AppData\\Roaming\\herdr-core\\templates');
    expect(
      herdrTemplatesDirOf({
        env: {},
        platform: 'darwin',
        homeDir: '/Users/alice',
      }),
    ).toBe('/Users/alice/.config/herdr-core/templates');
  });
});

describe('templates sync', () => {
  it('writes templates for manifest operators and mechanic using configured models', async () => {
    const repo = createRepo(baseConfig());
    const targetDir = makeTempDir('genba-templates-out-');
    const out: string[] = [];

    const code = await runTemplatesSync(depsOf(repo, out), {
      dryRun: false,
      json: true,
      prune: false,
      dir: targetDir,
    });

    const result = JSON.parse(out[0] ?? '{}') as TemplatesSyncResult;
    expect(code).toBe(EXIT.ok);
    expect(result.dir).toBe(targetDir);
    expect(result.line).toBeNull();
    expect(result.warnings).toEqual([]);
    expect(result.templates.map((t) => [t.operator, t.action])).toEqual([
      ['builder', 'created'],
      ['mechanic', 'created'],
      ['planner', 'created'],
    ]);

    const builderMd = readFileSync(
      join(targetDir, 'demo-app-builder.md'),
      'utf8',
    );
    expect(builderMd).toContain('command: claude --model sonnet');
    expect(builderMd).toContain('generated_by: genba');
    expect(builderMd).toContain('genba_project: demo-app');
    expect(builderMd).toContain('genba_role: builder');

    const plannerMd = readFileSync(
      join(targetDir, 'demo-app-planner.md'),
      'utf8',
    );
    expect(plannerMd).toContain(
      'command: claude --model haiku --permission-mode plan',
    );
  });

  it('updates only changed operator templates on re-sync', async () => {
    const repo = createRepo(baseConfig());
    const targetDir = makeTempDir('genba-templates-out-');

    await runTemplatesSync(depsOf(repo, []), {
      dryRun: false,
      json: true,
      prune: false,
      dir: targetDir,
    });

    const updated = baseConfig();
    updated.operators.builder.model = 'opus';
    writeRepoFile(repo, '.genba/config.json', JSON.stringify(updated, null, 2));

    const out: string[] = [];
    await runTemplatesSync(depsOf(repo, out), {
      dryRun: false,
      json: true,
      prune: false,
      dir: targetDir,
    });

    const result = JSON.parse(out[0] ?? '{}') as TemplatesSyncResult;
    expect(result.templates.map((t) => [t.operator, t.action])).toEqual([
      ['builder', 'updated'],
      ['mechanic', 'unchanged'],
      ['planner', 'unchanged'],
    ]);
    expect(
      readFileSync(join(targetDir, 'demo-app-builder.md'), 'utf8'),
    ).toContain('command: claude --model opus');
  });

  it('applies --line operator overrides and --prefix naming', async () => {
    const repo = createRepo(baseConfig());
    const targetDir = makeTempDir('genba-templates-out-');
    writeRepoFile(
      repo,
      '.genba/lines/fast.yml',
      [
        'name: fast',
        'description: fast lane',
        'operators:',
        '  builder:',
        '    model: haiku',
        'stations:',
        '  - id: build',
        '    kind: operator',
        '    operator: builder',
        'deliver:',
        '  report: report.md',
      ].join('\n'),
    );
    const out: string[] = [];

    const code = await runTemplatesSync(depsOf(repo, out), {
      dryRun: false,
      json: true,
      prune: false,
      dir: targetDir,
      line: 'fast',
      prefix: 'custom',
    });

    const result = JSON.parse(out[0] ?? '{}') as TemplatesSyncResult;
    expect(code).toBe(EXIT.ok);
    expect(result.line).toBe('fast');
    expect(result.templates.map((t) => t.fileName)).toEqual([
      'custom-builder.md',
      'custom-mechanic.md',
    ]);
    const builderMd = readFileSync(
      join(targetDir, 'custom-builder.md'),
      'utf8',
    );
    expect(builderMd).toContain('command: claude --model haiku');
    expect(builderMd).toContain('genba_line: fast');
  });

  it('performs zero writes or deletes during --dry-run', async () => {
    const repo = createRepo(baseConfig());
    const targetDir = makeTempDir('genba-templates-out-');
    const orphanPath = join(targetDir, 'demo-app-old.md');
    writeFileSync(
      orphanPath,
      [
        '---',
        'description: old',
        'command: claude',
        'generated_by: genba',
        'genba_project: demo-app',
        'genba_role: old',
        '---',
        '',
        'Old body',
      ].join('\n'),
    );
    const out: string[] = [];

    await runTemplatesSync(depsOf(repo, out), {
      dryRun: true,
      json: true,
      prune: true,
      dir: targetDir,
    });

    const result = JSON.parse(out[0] ?? '{}') as TemplatesSyncResult;
    expect(result.dryRun).toBe(true);
    expect(result.templates.map((t) => [t.operator, t.action])).toEqual([
      ['builder', 'created'],
      ['mechanic', 'created'],
      ['planner', 'created'],
      ['old', 'pruned'],
    ]);
    expect(existsSync(join(targetDir, 'demo-app-builder.md'))).toBe(false);
    expect(existsSync(orphanPath)).toBe(true);
  });

  it('skips unmanaged hand-written template files without overwriting', async () => {
    const repo = createRepo(baseConfig());
    const targetDir = makeTempDir('genba-templates-out-');
    const handWritten =
      '---\ndescription: custom\ncommand: my-cli\n---\n\nMine\n';
    writeFileSync(join(targetDir, 'demo-app-builder.md'), handWritten);
    const out: string[] = [];

    await runTemplatesSync(depsOf(repo, out), {
      dryRun: false,
      json: true,
      prune: false,
      dir: targetDir,
    });

    const result = JSON.parse(out[0] ?? '{}') as TemplatesSyncResult;
    const builder = result.templates.find((t) => t.operator === 'builder');
    expect(builder?.action).toBe('skipped');
    expect(
      result.warnings.some((warning) =>
        warning.includes('not managed by genba'),
      ),
    ).toBe(true);
    expect(readFileSync(join(targetDir, 'demo-app-builder.md'), 'utf8')).toBe(
      handWritten,
    );
  });

  it('prunes only stale templates belonging to this project and scope', async () => {
    const repo = createRepo(baseConfig());
    const targetDir = makeTempDir('genba-templates-out-');
    const ownOrphan = join(targetDir, 'demo-app-retired.md');
    const otherProject = join(targetDir, 'other-app-builder.md');
    const handWritten = join(targetDir, 'notes.md');
    writeFileSync(
      ownOrphan,
      '---\ngenerated_by: genba\ngenba_project: demo-app\ngenba_role: retired\n---\n',
    );
    writeFileSync(
      otherProject,
      '---\ngenerated_by: genba\ngenba_project: other-app\ngenba_role: builder\n---\n',
    );
    writeFileSync(handWritten, '---\ndescription: manual\n---\n');
    const out: string[] = [];

    await runTemplatesSync(depsOf(repo, out), {
      dryRun: false,
      json: true,
      prune: true,
      dir: targetDir,
    });

    const result = JSON.parse(out[0] ?? '{}') as TemplatesSyncResult;
    expect(
      result.templates
        .filter((t) => t.action === 'pruned')
        .map((t) => t.fileName),
    ).toEqual(['demo-app-retired.md']);
    expect(existsSync(ownOrphan)).toBe(false);
    expect(existsSync(otherProject)).toBe(true);
    expect(existsSync(handWritten)).toBe(true);
  });

  it('warns on uninstalled runners while still writing, and skips unsupported runners', async () => {
    const config = baseConfig();
    config.operators.planner.runner = 'legacy';
    const repo = createRepo(config);
    const targetDir = makeTempDir('genba-templates-out-');
    const out: string[] = [];

    await runTemplatesSync(
      depsOf(repo, out, {
        catalog: stubCatalog({
          installed: { claude: false },
          unsupported: ['legacy'],
        }),
      }),
      {
        dryRun: false,
        json: true,
        prune: false,
        dir: targetDir,
      },
    );

    const result = JSON.parse(out[0] ?? '{}') as TemplatesSyncResult;
    expect(result.templates.find((t) => t.operator === 'builder')?.action).toBe(
      'created',
    );
    expect(result.templates.find((t) => t.operator === 'planner')?.action).toBe(
      'skipped',
    );
    expect(
      result.warnings.some((warning) => warning.includes('is not installed')),
    ).toBe(true);
    expect(
      result.warnings.some((warning) =>
        warning.includes('does not support interactive templates'),
      ),
    ).toBe(true);
    expect(existsSync(join(targetDir, 'demo-app-builder.md'))).toBe(true);
    expect(existsSync(join(targetDir, 'demo-app-planner.md'))).toBe(false);
  });
});

describe('templates ls', () => {
  it('reports synced, stale, missing, conflict, and orphaned states in json and human output', async () => {
    const repo = createRepo(baseConfig());
    const targetDir = makeTempDir('genba-templates-out-');

    await runTemplatesSync(depsOf(repo, []), {
      dryRun: false,
      json: true,
      prune: false,
      dir: targetDir,
    });

    const syncedJsonOut: string[] = [];
    const syncedHumanOut: string[] = [];
    await runTemplatesList(depsOf(repo, syncedJsonOut), {
      json: true,
      dir: targetDir,
    });
    await runTemplatesList(depsOf(repo, syncedHumanOut), {
      json: false,
      dir: targetDir,
    });
    const syncedResult = JSON.parse(
      syncedJsonOut[0] ?? '{}',
    ) as TemplatesListResult;
    expect(
      syncedResult.templates.map((entry) => [entry.fileName, entry.status]),
    ).toEqual([
      ['demo-app-builder.md', 'synced'],
      ['demo-app-mechanic.md', 'synced'],
      ['demo-app-planner.md', 'synced'],
    ]);
    expect(syncedHumanOut[0]).toContain('synced   demo-app-builder.md');
    expect(syncedHumanOut[0]).toContain('synced   demo-app-mechanic.md');
    expect(syncedHumanOut[0]).toContain('synced   demo-app-planner.md');

    writeFileSync(
      join(targetDir, 'demo-app-builder.md'),
      '---\ngenerated_by: genba\ngenba_project: demo-app\ngenba_role: builder\n---\n\nold\n',
    );
    rmSync(join(targetDir, 'demo-app-mechanic.md'));
    writeFileSync(
      join(targetDir, 'demo-app-planner.md'),
      '---\ndescription: manual\n---\n\nhand written\n',
    );
    writeFileSync(
      join(targetDir, 'demo-app-orphan.md'),
      '---\ngenerated_by: genba\ngenba_project: demo-app\ngenba_role: orphan\n---\n',
    );

    const jsonOut: string[] = [];
    const humanOut: string[] = [];
    await runTemplatesList(depsOf(repo, jsonOut), {
      json: true,
      dir: targetDir,
    });
    await runTemplatesList(depsOf(repo, humanOut), {
      json: false,
      dir: targetDir,
    });

    const result = JSON.parse(jsonOut[0] ?? '{}') as TemplatesListResult;
    expect(
      result.templates.map((entry) => [entry.fileName, entry.status]),
    ).toEqual([
      ['demo-app-builder.md', 'stale'],
      ['demo-app-mechanic.md', 'missing'],
      ['demo-app-planner.md', 'conflict'],
      ['demo-app-orphan.md', 'orphaned'],
    ]);
    expect(humanOut[0]).toContain('stale    demo-app-builder.md');
    expect(humanOut[0]).toContain('missing  demo-app-mechanic.md');
    expect(humanOut[0]).toContain('conflict demo-app-planner.md');
    expect(humanOut[0]).toContain('orphaned demo-app-orphan.md');
  });
});

describe('doctor herdr templates drift check', () => {
  it('stays silent when no templates are synced and warns when synced templates are stale', async () => {
    const repo = createRepo(baseConfig());
    const xdgHome = makeTempDir('genba-xdg-');
    const prevXdg = process.env['XDG_CONFIG_HOME'];
    process.env['XDG_CONFIG_HOME'] = xdgHome;

    try {
      const firstOut: string[] = [];
      await runDoctor(depsOf(repo, firstOut), { json: true });
      const firstChecks = JSON.parse(firstOut[0] ?? '[]') as DoctorCheck[];
      expect(
        firstChecks.find((check) => check.name === 'herdr templates')?.level,
      ).toBe('ok');

      await runTemplatesSync(depsOf(repo, []), {
        dryRun: false,
        json: true,
        prune: false,
      });

      const syncedOut: string[] = [];
      await runDoctor(depsOf(repo, syncedOut), { json: true });
      const syncedChecks = JSON.parse(syncedOut[0] ?? '[]') as DoctorCheck[];
      expect(
        syncedChecks.find((check) => check.name === 'herdr templates'),
      ).toMatchObject({ level: 'ok', detail: 'up to date' });

      const changed = baseConfig();
      changed.operators.builder.model = 'opus';
      writeRepoFile(
        repo,
        '.genba/config.json',
        JSON.stringify(changed, null, 2),
      );

      const staleOut: string[] = [];
      await runDoctor(depsOf(repo, staleOut), { json: true });
      const staleChecks = JSON.parse(staleOut[0] ?? '[]') as DoctorCheck[];
      const drift = staleChecks.find(
        (check) => check.name === 'herdr templates',
      );
      expect(drift?.level).toBe('warn');
      expect(drift?.detail).toContain('genba templates sync');
    } finally {
      if (prevXdg === undefined) {
        delete process.env['XDG_CONFIG_HOME'];
      } else {
        process.env['XDG_CONFIG_HOME'] = prevXdg;
      }
    }
  });
});
