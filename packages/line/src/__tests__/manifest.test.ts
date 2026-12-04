import { describe, expect, expectTypeOf, it } from 'vitest';
import { parseRepoManifest } from '../manifest.ts';
import type { RepoManifest } from '../manifest.ts';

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

  it('rejects empty project names and invalid cell counts', () => {
    expect(() => parseRepoManifest({ project: '   ' })).toThrow();
    expect(() =>
      parseRepoManifest({ project: 'demo', defaults: { cells: 0 } }),
    ).toThrow();
  });

  it('leaves the order cost cap unset by default', () => {
    expect(
      parseRepoManifest({ project: 'demo' }).defaults.maxOrderCostUsd,
    ).toBeUndefined();
  });

  it('accepts a positive order cost cap', () => {
    expect(
      parseRepoManifest({
        project: 'demo',
        defaults: { maxOrderCostUsd: 2.5 },
      }).defaults.maxOrderCostUsd,
    ).toBe(2.5);
  });

  it.each([0, -1])('rejects an order cost cap of %s', (maxOrderCostUsd) => {
    expect(() =>
      parseRepoManifest({ project: 'demo', defaults: { maxOrderCostUsd } }),
    ).toThrow();
  });
});
