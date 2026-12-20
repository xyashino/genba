import { describe, expect, it } from 'vitest';
import { agentsOf, parseLine } from '../line.ts';

const LINE = `name: standard
description: Build behind quality gate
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

const MECHANIC = `mechanic:
  profile: mechanic
  runner: codex
  timeout: 5m
  permission: read
`;

describe('Line mechanic', () => {
  it('parses a line without mechanic and leaves it to the repo config', () => {
    const line = parseLine(LINE);

    expect(line.mechanic).toBeUndefined();
    expect(agentsOf(line).map((agent) => agent.profile)).toEqual(['builder']);
  });

  it('keeps a per-line mechanic that overrides the repo config', () => {
    const line = parseLine(`${LINE}${MECHANIC}`);

    expect(line.mechanic).toMatchObject({
      runner: 'codex',
      timeoutMs: 300_000,
    });
    expect(agentsOf(line).map((agent) => agent.profile)).toEqual([
      'builder',
      'mechanic',
    ]);
  });
});

const REPO_OPERATORS = {
  builder: {
    profile: 'builder',
    runner: 'claude',
    model: 'haiku',
    timeoutMs: 3_600_000,
    permission: 'write' as const,
  },
  doctor: {
    profile: 'doctor',
    runner: 'claude',
    model: 'sonnet',
    timeoutMs: 1_200_000,
    permission: 'read' as const,
  },
};

const LINE_WITHOUT_OPERATORS = `name: standard
description: Inherit operators from config
stations:
  - id: build
    kind: operator
    operator: builder
  - id: audit
    kind: operator
    operator: doctor
deliver:
  commit: build.commit
  report: build.report
`;

describe('Line repo-wide operator inheritance', () => {
  it('inherits omitted operators from the repo manifest', () => {
    const line = parseLine(LINE_WITHOUT_OPERATORS, REPO_OPERATORS);

    expect(line.operators['builder']).toEqual(REPO_OPERATORS.builder);
    expect(line.operators['doctor']).toEqual(REPO_OPERATORS.doctor);
  });

  it('merges partial per-line operator overrides and clears model with null', () => {
    const line = parseLine(
      `${LINE_WITHOUT_OPERATORS}operators:
  doctor:
    model: haiku
  builder:
    runner: codex
    model: null
`,
      REPO_OPERATORS,
    );

    expect(line.operators['doctor']).toEqual({
      ...REPO_OPERATORS.doctor,
      model: 'haiku',
    });
    expect(line.operators['builder']).toEqual({
      profile: 'builder',
      runner: 'codex',
      timeoutMs: 3_600_000,
      permission: 'write',
    });
    expect(line.operators['builder']).not.toHaveProperty('model');
  });

  it('rejects partial operator definitions that have no repo-wide base', () => {
    expect(() =>
      parseLine(
        `${LINE_WITHOUT_OPERATORS}operators:
  builder:
    model: sonnet
`,
      ),
    ).toThrow('missing required field');
  });
});

const inspectionLine = (extra = ''): string => `name: standard
description: Inspection retries
operators:
  builder:
    profile: builder
    runner: claude
    timeout: 60m
    permission: write
stations:
  - id: build
    kind: operator
    operator: builder
  - id: gate
    kind: inspection
    timeout: 5m
    exec:
      - bun test
${extra}deliver:
  commit: build.commit
  report: build.report
`;

describe('Inspection flakyRetries', () => {
  it('defaults flakyRetries to 0 when omitted', () => {
    const line = parseLine(inspectionLine());
    const gate = line.stations[1];

    expect(gate?.kind).toBe('inspection');
    if (gate?.kind === 'inspection') expect(gate.flakyRetries).toBe(0);
  });

  it('accepts non-negative integer flakyRetries', () => {
    const line = parseLine(inspectionLine('    flakyRetries: 1\n'));
    const gate = line.stations[1];

    expect(gate?.kind).toBe('inspection');
    if (gate?.kind === 'inspection') expect(gate.flakyRetries).toBe(1);
  });

  it('rejects negative and non-integer flakyRetries', () => {
    expect(() => parseLine(inspectionLine('    flakyRetries: -1\n'))).toThrow();
    expect(() =>
      parseLine(inspectionLine('    flakyRetries: 1.5\n')),
    ).toThrow();
  });
});
