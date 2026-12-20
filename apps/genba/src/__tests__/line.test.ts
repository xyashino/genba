import { describe, expect, it } from 'vitest';
import { templateAssets } from '../builtin/assets.ts';
import { BUILTIN_LINES } from '../builtin/registry.ts';
import { checksOfLine, parseLine } from '@repo/line/line';
import {
  DEFAULT_BUILTIN,
  DEFAULT_OPERATORS,
  operatorsOf,
  parseRepoManifest,
} from '@repo/line/manifest';

const LINE_PREFIX = '.genba/lines/';

const defaultOperators = operatorsOf(
  parseRepoManifest({
    project: 'demo',
    builtin: DEFAULT_BUILTIN,
    operators: DEFAULT_OPERATORS,
  }),
);

const written = (values: { runner: string; hasOrigin: boolean }) =>
  templateAssets({
    project: { setup: ['npm ci'], verify: ['npm test'] },
    ...values,
  })
    .filter((asset) => asset.path.startsWith(LINE_PREFIX))
    .map((asset) => parseLine(asset.text, defaultOperators));

const edited = (from: string, to: string): string =>
  BUILTIN_LINES.standard.replace(from, to);

const INLINE_OPERATOR_LINE = `name: standard
description: Inline operator checks
operators:
  builder:
    profile: builder
    runner: claude
    model: haiku
    timeout: 60m
    permission: write
stations:
  - id: build
    kind: operator
    operator: builder
deliver:
  commit: build.commit
  report: build.report
`;

describe('Line files', () => {
  it('writes the detected commands into every line and inherits repo operators', () => {
    const lines = written({ runner: 'claude', hasOrigin: true });

    expect(lines.map((line) => line.name).sort()).toEqual([
      'fast',
      'feature',
      'rebase',
      'standard',
    ]);
    const rebase = lines.find((line) => line.name === 'rebase');
    expect(rebase?.deliver).toEqual({
      report: 'rebase.report',
      to: 'branch',
      requireAdr: false,
    });
    for (const line of lines) {
      expect(line.changeover.root?.exec).toEqual(['git fetch origin']);
      expect(line.mechanic).toBeUndefined();
      expect(line.changeover.worktree?.exec).toEqual(['npm ci']);
      expect(checksOfLine(line)).toEqual(['npm test']);
    }
  });

  it('drops the fetch hook without an origin', () => {
    const [line] = written({ runner: 'codex', hasOrigin: false });

    expect(line?.changeover.root).toBeUndefined();
  });

  it('reads durations and defaults them to 30 minutes', () => {
    const line = parseLine(
      INLINE_OPERATOR_LINE.replace('timeout: 60m', 'timeout: 90s'),
    );

    expect(line.operators['builder']?.timeoutMs).toBe(90_000);
    expect(
      parseLine(INLINE_OPERATOR_LINE.replace('    timeout: 60m\n', ''))
        .operators['builder']?.timeoutMs,
    ).toBe(1_800_000);
  });

  it.each([
    ['operator: builder', 'operator: ghost', 'unknown operator'],
    ['retry: build', 'retry: audit', 'earlier station'],
    ['id: quality-gate', 'id: deliver', 'reserved'],
    ['stations:', 'workspace: {}\nstations:', 'workspace'],
  ])('rejects %s changed to %s', (from, to, reason) => {
    expect(() => parseLine(edited(from, to), defaultOperators)).toThrow(reason);
  });

  it.each([
    ['permission: write', 'headless: false', 'headless'],
    ['timeout: 60m', 'timeout: soon', 'duration'],
  ])('rejects invalid operator %s changed to %s', (from, to, reason) => {
    expect(() => parseLine(INLINE_OPERATOR_LINE.replace(from, to))).toThrow(
      reason,
    );
  });
});
