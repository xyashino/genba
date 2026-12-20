import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  CONFIG_VERSION,
  DEFAULT_BUILTIN,
  MIN_SUPPORTED_CONFIG_VERSION,
  migrateManifestConfig,
  operatorsOf,
  parseRepoManifest,
} from '../manifest.ts';
import type {
  ConfigMigrationResult,
  MemoryConfig,
  RepoManifest,
} from '../manifest.ts';

const base = (extra: Record<string, unknown> = {}) => ({
  project: 'demo',
  builtin: DEFAULT_BUILTIN,
  ...extra,
});

describe('Repo manifest parser', () => {
  it('fills sensible defaults when only project name and builtin are supplied', () => {
    const manifest = parseRepoManifest({
      project: 'payments-api',
      builtin: DEFAULT_BUILTIN,
    });

    expect(manifest.project).toBe('payments-api');
    expect(manifest.git).toEqual({ provider: 'github', baseBranch: 'main' });
    expect(manifest.defaults).toEqual({
      line: 'standard',
      cells: 1,
      minRemainingUsagePct: 10,
    });
    expectTypeOf(manifest).toEqualTypeOf<RepoManifest>();
  });

  it('parses custom gitlab host, and defaults', () => {
    const manifest = parseRepoManifest(
      base({
        project: 'core-service',
        git: { provider: 'gitlab', host: 'gitlab.company.com' },
        defaults: { line: 'feature', cells: 3 },
      }),
    );

    expect(manifest.git).toEqual({
      provider: 'gitlab',
      host: 'gitlab.company.com',
      baseBranch: 'main',
    });
    expect(manifest.defaults.cells).toBe(3);
  });

  it('reads rule and skill folders from inside the repo only', () => {
    expect(parseRepoManifest(base())).toMatchObject({
      rules: '.agents/rules',
      skills: '.agents/skills',
    });
    expect(parseRepoManifest(base({ rules: './docs/rules/' })).rules).toBe(
      'docs/rules',
    );
    for (const rules of ['/etc', '../shared', './']) {
      expect(() => parseRepoManifest(base({ rules }))).toThrow();
    }
  });

  it('rejects Windows drive, UNC and backslash traversal folders', () => {
    for (const rules of [
      'C:\\secrets',
      'c:/secrets',
      '\\\\server\\share',
      '..\\shared',
      'docs\\..\\..\\shared',
    ]) {
      expect(() => parseRepoManifest(base({ rules }))).toThrow(
        'use a folder inside the repo',
      );
    }
  });

  it('stores a backslash rules folder with forward slashes', () => {
    expect(parseRepoManifest(base({ rules: 'docs\\rules\\' })).rules).toBe(
      'docs/rules',
    );
  });

  it('requires builtin.mechanic, builtin.kaizen, and builtin.rebaser', () => {
    expect(() => parseRepoManifest({ project: 'demo' })).toThrow(/builtin/i);
    for (const missing of ['mechanic', 'kaizen', 'rebaser'] as const) {
      const builtin = { ...DEFAULT_BUILTIN };
      delete (builtin as Record<string, unknown>)[missing];
      expect(() => parseRepoManifest({ project: 'demo', builtin })).toThrow(
        missing,
      );
    }
  });

  it('parses builtin roles including a mechanic without a model', () => {
    const manifest = parseRepoManifest(
      base({
        builtin: {
          ...DEFAULT_BUILTIN,
          mechanic: {
            profile: 'mechanic',
            runner: 'codex',
            timeout: '5m',
            permission: 'read',
          },
          kaizen: {
            profile: 'kaizen',
            runner: 'codex',
            timeout: '10m',
            permission: 'write',
          },
          rebaser: {
            profile: 'rebaser',
            runner: 'codex',
            timeout: '15m',
            permission: 'write',
          },
        },
      }),
    );

    expect(manifest.builtin.mechanic).toEqual({
      profile: 'mechanic',
      runner: 'codex',
      timeoutMs: 300_000,
      permission: 'read',
    });
    expect(manifest.builtin.kaizen).toEqual({
      profile: 'kaizen',
      runner: 'codex',
      timeoutMs: 600_000,
      permission: 'write',
    });
    expect(manifest.builtin.rebaser).toEqual({
      profile: 'rebaser',
      runner: 'codex',
      timeoutMs: 900_000,
      permission: 'write',
    });
    expect(operatorsOf(manifest)['rebaser']).toEqual(manifest.builtin.rebaser);
  });

  it('defaults repo-wide operators to empty and parses configured operators', () => {
    expect(parseRepoManifest(base()).operators).toEqual({});

    const manifest = parseRepoManifest(
      base({
        operators: {
          builder: {
            profile: 'builder',
            runner: 'codex',
            timeout: '45m',
            permission: 'write',
          },
          doctor: {
            profile: 'doctor',
            runner: 'claude',
            model: 'opus',
            timeout: '20m',
            permission: 'read',
          },
        },
      }),
    );

    expect(manifest.operators['builder']).toEqual({
      profile: 'builder',
      runner: 'codex',
      timeoutMs: 2_700_000,
      permission: 'write',
    });
    expect(manifest.operators['doctor']).toEqual({
      profile: 'doctor',
      runner: 'claude',
      model: 'opus',
      timeoutMs: 1_200_000,
      permission: 'read',
    });
  });

  it('passes no extra variables unless the repo lists them', () => {
    expect(parseRepoManifest(base()).envAllowlist).toEqual([]);
    expect(
      parseRepoManifest(base({ envAllowlist: ['MY_TEST_DB'] })).envAllowlist,
    ).toEqual(['MY_TEST_DB']);
  });

  it('rejects reserved and malformed variable names in the allowlist', () => {
    for (const envAllowlist of [
      ['GENBA_PORT'],
      ['BAD-NAME'],
      ['1ABC'],
      ['A=B'],
    ]) {
      expect(() => parseRepoManifest(base({ envAllowlist }))).toThrow();
    }
  });

  it('parses memory feature flags and keeps string memory paths compatible', () => {
    const defaults = parseRepoManifest(base());
    const legacy = parseRepoManifest(base({ memory: './docs/mem/' }));
    const custom = parseRepoManifest(
      base({
        memory: { enabled: false, dir: 'docs/mem', autoUpdate: true },
      }),
    );

    expect(defaults.memory).toEqual({
      enabled: true,
      dir: '.genba/memory',
      autoUpdate: false,
    });
    expect(legacy.memory).toEqual({
      enabled: true,
      dir: 'docs/mem',
      autoUpdate: false,
    });
    expect(custom.memory).toEqual({
      enabled: false,
      dir: 'docs/mem',
      autoUpdate: true,
    });
    expectTypeOf(defaults.memory).toEqualTypeOf<MemoryConfig>();
  });

  it('rejects empty project names and invalid cell counts', () => {
    expect(() => parseRepoManifest(base({ project: '   ' }))).toThrow();
    expect(() => parseRepoManifest(base({ defaults: { cells: 0 } }))).toThrow();
  });

  it('migrates missing configVersion from 0 to 1 and normalizes string memory', () => {
    const result = migrateManifestConfig(base({ memory: './docs/mem/' }));

    expect(CONFIG_VERSION).toBe(1);
    expect(MIN_SUPPORTED_CONFIG_VERSION).toBe(0);
    expect(result).toEqual({
      config: base({
        configVersion: 1,
        memory: { enabled: true, dir: './docs/mem/', autoUpdate: false },
      }),
      fromVersion: 0,
      toVersion: 1,
      changed: true,
    });
    expectTypeOf(result).toEqualTypeOf<ConfigMigrationResult>();
    expect(parseRepoManifest(base({ memory: './docs/mem/' }))).toMatchObject({
      configVersion: 1,
      memory: { enabled: true, dir: 'docs/mem', autoUpdate: false },
    });
  });

  it('keeps migrateManifestConfig idempotent once at latest version', () => {
    const migrated = migrateManifestConfig(base());
    const again = migrateManifestConfig(migrated.config);

    expect(again).toEqual({
      config: base({ configVersion: 1 }),
      fromVersion: 1,
      toVersion: 1,
      changed: false,
    });
  });

  it('rejects future or negative configVersion with actionable errors', () => {
    expect(() => parseRepoManifest(base({ configVersion: 2 }))).toThrow(
      'configVersion 2 requires a newer genba CLI; run `genba update`',
    );
    expect(() => parseRepoManifest(base({ configVersion: -1 }))).toThrow(
      'configVersion -1 is not supported',
    );
    expect(() => parseRepoManifest(base({ configVersion: '1' }))).toThrow(
      'configVersion must be a non-negative integer',
    );
  });

  it('validates minGenbaVersion against the running CLI version', () => {
    const manifest = parseRepoManifest(base({ minGenbaVersion: '0.1.0' }), {
      cliVersion: '0.1.0',
    });

    expect(manifest.minGenbaVersion).toBe('0.1.0');
    expectTypeOf(manifest.configVersion).toEqualTypeOf<number | undefined>();
    expectTypeOf(manifest.minGenbaVersion).toEqualTypeOf<string | undefined>();
    expect(
      parseRepoManifest(base({ minGenbaVersion: '0.1.0' }), {
        cliVersion: '1.2.3',
      }).minGenbaVersion,
    ).toBe('0.1.0');
    expect(() =>
      parseRepoManifest(base({ minGenbaVersion: '0.2.0' }), {
        cliVersion: '0.1.0',
      }),
    ).toThrow(
      'config requires genba >= 0.2.0, running 0.1.0; run `genba update`',
    );
    expect(() =>
      parseRepoManifest(base({ minGenbaVersion: 'invalid' })),
    ).toThrow();
  });
});
