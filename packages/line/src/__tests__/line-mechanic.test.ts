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
