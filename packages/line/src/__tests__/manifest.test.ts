import { describe, expect, expectTypeOf, it } from 'vitest';
import { memoryOperatorOf, parseRepoManifest } from '../manifest.ts';
import type { MemoryConfig, RepoManifest } from '../manifest.ts';

describe('Repo manifest parser', () => {
  it('fills sensible defaults when only project name is supplied', () => {
    const manifest = parseRepoManifest({ project: 'payments-api' });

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
    const manifest = parseRepoManifest({
      project: 'core-service',
      git: { provider: 'gitlab', host: 'gitlab.company.com' },
      defaults: { line: 'feature', cells: 3 },
    });

    expect(manifest.git).toEqual({
      provider: 'gitlab',
      host: 'gitlab.company.com',
      baseBranch: 'main',
    });
    expect(manifest.defaults.cells).toBe(3);
  });

  it('reads rule and skill folders from inside the repo only', () => {
    expect(parseRepoManifest({ project: 'demo' })).toMatchObject({
      rules: '.agents/rules',
      skills: '.agents/skills',
    });
    expect(
      parseRepoManifest({ project: 'demo', rules: './docs/rules/' }).rules,
    ).toBe('docs/rules');
    for (const rules of ['/etc', '../shared', './']) {
      expect(() => parseRepoManifest({ project: 'demo', rules })).toThrow();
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
      expect(() => parseRepoManifest({ project: 'demo', rules })).toThrow(
        'use a folder inside the repo',
      );
    }
  });

  it('stores a backslash rules folder with forward slashes', () => {
    expect(
      parseRepoManifest({ project: 'demo', rules: 'docs\\rules\\' }).rules,
    ).toBe('docs/rules');
  });

  it('gives every repo the default mechanic when config omits it', () => {
    expect(parseRepoManifest({ project: 'demo' }).mechanic).toEqual({
      profile: 'mechanic',
      runner: 'claude',
      model: 'sonnet',
      timeoutMs: 1_200_000,
      permission: 'read',
    });
  });

  it('reads a mechanic agent from config without a model', () => {
    const manifest = parseRepoManifest({
      project: 'demo',
      mechanic: {
        profile: 'mechanic',
        runner: 'codex',
        timeout: '5m',
        permission: 'read',
      },
    });

    expect(manifest.mechanic).toEqual({
      profile: 'mechanic',
      runner: 'codex',
      timeoutMs: 300_000,
      permission: 'read',
    });
  });

  it('defaults repo-wide operators to empty and parses configured operators', () => {
    expect(parseRepoManifest({ project: 'demo' }).operators).toEqual({});

    const manifest = parseRepoManifest({
      project: 'demo',
      operators: {
        builder: {
          profile: 'builder',
          runner: 'codex',
          timeout: '45m',
          permission: 'write',
        },
        kaizen: {
          profile: 'kaizen',
          runner: 'claude',
          model: 'opus',
          timeout: '30m',
          permission: 'write',
        },
      },
    });

    expect(manifest.operators['builder']).toEqual({
      profile: 'builder',
      runner: 'codex',
      timeoutMs: 2_700_000,
      permission: 'write',
    });
    expect(manifest.operators['kaizen']).toEqual({
      profile: 'kaizen',
      runner: 'claude',
      model: 'opus',
      timeoutMs: 1_800_000,
      permission: 'write',
    });
  });

  it('uses operators.mechanic when top-level mechanic is omitted', () => {
    const manifest = parseRepoManifest({
      project: 'demo',
      operators: {
        mechanic: {
          profile: 'mechanic',
          runner: 'codex',
          timeout: '10m',
          permission: 'read',
        },
      },
    });

    expect(manifest.mechanic).toEqual({
      profile: 'mechanic',
      runner: 'codex',
      timeoutMs: 600_000,
      permission: 'read',
    });
  });

  it('passes no extra variables unless the repo lists them', () => {
    expect(parseRepoManifest({ project: 'demo' }).envAllowlist).toEqual([]);
    expect(
      parseRepoManifest({ project: 'demo', envAllowlist: ['MY_TEST_DB'] })
        .envAllowlist,
    ).toEqual(['MY_TEST_DB']);
  });

  it('rejects reserved and malformed variable names in the allowlist', () => {
    for (const envAllowlist of [
      ['GENBA_PORT'],
      ['BAD-NAME'],
      ['1ABC'],
      ['A=B'],
    ]) {
      expect(() =>
        parseRepoManifest({ project: 'demo', envAllowlist }),
      ).toThrow();
    }
  });

  it('parses memory feature flags and keeps string memory paths compatible', () => {
    const defaults = parseRepoManifest({ project: 'demo' });
    const legacy = parseRepoManifest({
      project: 'demo',
      memory: './docs/mem/',
    });
    const custom = parseRepoManifest({
      project: 'demo',
      memory: { enabled: false, dir: 'docs/mem', autoUpdate: true },
    });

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

  it('resolves the memory operator from repo operators or the default kaizen agent', () => {
    const fallback = memoryOperatorOf(parseRepoManifest({ project: 'demo' }));
    const custom = memoryOperatorOf(
      parseRepoManifest({
        project: 'demo',
        operators: {
          kaizen: {
            profile: 'kaizen',
            runner: 'codex',
            timeout: '10m',
            permission: 'write',
          },
        },
      }),
    );

    expect(fallback).toMatchObject({
      profile: 'kaizen',
      runner: 'claude',
      permission: 'write',
    });
    expect(custom).toMatchObject({
      profile: 'kaizen',
      runner: 'codex',
      timeoutMs: 600_000,
      permission: 'write',
    });
  });

  it('rejects empty project names and invalid cell counts', () => {
    expect(() => parseRepoManifest({ project: '   ' })).toThrow();
    expect(() =>
      parseRepoManifest({ project: 'demo', defaults: { cells: 0 } }),
    ).toThrow();
  });
});
