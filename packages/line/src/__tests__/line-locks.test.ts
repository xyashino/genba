import { describe, expect, it } from 'vitest';
import { parseLine } from '../line.ts';

const lineWithStations = (stations: string) => `name: locks-test
description: Test station locks and concurrency
operators:
  builder:
    profile: builder
    runner: claude
    timeout: 30m
    permission: write
stations:
${stations}
deliver:
  commit: build.commit
  report: build.report
`;

describe('Station locks and maxConcurrency', () => {
  it('defaults locks to empty array and leaves maxConcurrency undefined', () => {
    const line = parseLine(
      lineWithStations(`  - id: build
    kind: operator
    operator: builder
  - id: check
    kind: inspection
    timeout: 10m
    exec:
      - bun test`),
    );

    expect(line.stations[0]?.locks).toEqual([]);
    expect(line.stations[0]?.maxConcurrency).toBeUndefined();
    expect(line.stations[1]?.locks).toEqual([]);
    expect(line.stations[1]?.maxConcurrency).toBeUndefined();
  });

  it('accepts locks and maxConcurrency on operator and inspection stations', () => {
    const line = parseLine(
      lineWithStations(`  - id: build
    kind: operator
    operator: builder
    locks:
      - e2e-db
    maxConcurrency: 1
  - id: e2e
    kind: inspection
    timeout: 10m
    exec:
      - bun test
    locks:
      - e2e-db
      - browser
    maxConcurrency: 2`),
    );

    expect(line.stations[0]?.locks).toEqual(['e2e-db']);
    expect(line.stations[0]?.maxConcurrency).toBe(1);
    expect(line.stations[1]?.locks).toEqual(['e2e-db', 'browser']);
    expect(line.stations[1]?.maxConcurrency).toBe(2);
  });

  it.each([
    ['operator empty lock', 'operator', 'locks:\n      - ""'],
    ['operator whitespace lock', 'operator', 'locks:\n      - "   "'],
    ['operator zero maxConcurrency', 'operator', 'maxConcurrency: 0'],
    ['operator negative maxConcurrency', 'operator', 'maxConcurrency: -1'],
    ['operator float maxConcurrency', 'operator', 'maxConcurrency: 1.5'],
    ['inspection empty lock', 'inspection', 'locks:\n      - ""'],
    ['inspection whitespace lock', 'inspection', 'locks:\n      - "   "'],
    ['inspection zero maxConcurrency', 'inspection', 'maxConcurrency: 0'],
    ['inspection negative maxConcurrency', 'inspection', 'maxConcurrency: -1'],
    ['inspection float maxConcurrency', 'inspection', 'maxConcurrency: 1.5'],
  ])('rejects %s', (_label, kind, extra) => {
    const station =
      kind === 'operator'
        ? `  - id: build\n    kind: operator\n    operator: builder\n    ${extra}`
        : `  - id: check\n    kind: inspection\n    timeout: 10m\n    exec:\n      - bun test\n    ${extra}`;

    expect(() => parseLine(lineWithStations(station))).toThrow();
  });

  it('rejects unknown station keys alongside locks', () => {
    expect(() =>
      parseLine(
        lineWithStations(`  - id: build
    kind: operator
    operator: builder
    locks:
      - e2e-db
    maxParallel: 1`),
      ),
    ).toThrow('maxParallel');
  });
});
