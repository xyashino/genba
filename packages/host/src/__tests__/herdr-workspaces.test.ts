import { describe, expect, it } from 'vitest';
import { createHerdrWorkspaces } from '../herdr-workspaces.ts';
import { createProcessAdapter } from '../process/spawn.ts';
import type { ProcessPort } from '../ports/process.port.ts';

type RecordedCall = {
  command: string;
  args: string[];
  cwd: string;
};

type FakeTerminal = {
  address: string;
  state: 'live' | 'finished';
  labels: Record<string, string>;
};

const hcWith = (
  terminals: FakeTerminal[],
  onCall?: (
    command: string,
    args: readonly string[],
  ) => { exitCode: number; stdout: string; stderr: string } | undefined,
) => {
  const calls: RecordedCall[] = [];
  const processes: ProcessPort = {
    ...createProcessAdapter(),
    run: async (command, args, cwd) => {
      calls.push({ command, args: [...args], cwd });
      const override = onCall?.(command, args);
      if (override !== undefined) return override;
      if (args[0] === 'ls') {
        const required: Record<string, string> = {};
        for (let i = 0; i < args.length; i += 1) {
          if (args[i] === '--label' && args[i + 1] !== undefined) {
            const pair = args[i + 1]!;
            const eq = pair.indexOf('=');
            if (eq !== -1) {
              required[pair.slice(0, eq)] = pair.slice(eq + 1);
            }
          }
        }
        const matched = terminals
          .filter((terminal) =>
            Object.entries(required).every(
              ([key, value]) => terminal.labels[key] === value,
            ),
          )
          .map(({ address, state }) => ({ address, state }));
        return {
          exitCode: 0,
          stdout: JSON.stringify({ hidden_finished: 0, terminals: matched }),
          stderr: '',
        };
      }
      if (args[0] === 'kill') {
        const target = terminals.find((entry) => entry.address === args[1]);
        if (target !== undefined) target.state = 'finished';
        return { exitCode: 0, stdout: '', stderr: '' };
      }
      if (args[0] === 'rm') {
        const index = terminals.findIndex((entry) => entry.address === args[1]);
        if (index !== -1) terminals.splice(index, 1);
        return { exitCode: 0, stdout: '', stderr: '' };
      }
      return { exitCode: 0, stdout: '', stderr: '' };
    },
  };
  const port = createHerdrWorkspaces({
    process: processes,
    repoRoot: '/repo',
  });
  return { port, calls, terminals };
};

describe('herdr workspaces', () => {
  it('stops live and removes all terminals matching the workspace label', async () => {
    const { port, calls, terminals } = hcWith([
      {
        address: 't1',
        state: 'live',
        labels: {
          genba: 'true',
          genba_workspace: 'genba:proj-abc123:cell-1',
          'herdr.tab': 'logs',
        },
      },
      {
        address: 't2',
        state: 'finished',
        labels: {
          genba: 'true',
          genba_workspace: 'genba:proj-abc123:cell-1',
          'herdr.tab': 'build',
        },
      },
      {
        address: 't3',
        state: 'live',
        labels: {
          genba: 'true',
          genba_workspace: 'genba:proj-abc123:cell-2',
          'herdr.tab': 'logs',
        },
      },
      {
        address: 't4',
        state: 'live',
        labels: {
          genba_workspace: 'genba:proj-abc123:cell-1',
        },
      },
    ]);

    await port.remove('genba:proj-abc123:cell-1');

    expect(calls).toEqual([
      {
        command: 'hc',
        args: [
          'ls',
          '--all',
          '--json',
          '--label',
          'genba=true',
          '--label',
          'genba_workspace=genba:proj-abc123:cell-1',
        ],
        cwd: '/repo',
      },
      { command: 'hc', args: ['kill', 't1'], cwd: '/repo' },
      { command: 'hc', args: ['rm', 't1'], cwd: '/repo' },
      { command: 'hc', args: ['rm', 't2'], cwd: '/repo' },
    ]);
    expect(terminals.map((entry) => entry.address)).toEqual(['t3', 't4']);
  });

  it('sanitizes the workspace label before querying hc', async () => {
    const { port, calls } = hcWith([]);

    await port.remove('genba:my proj-abc123:cell-1');

    expect(calls[0]).toEqual({
      command: 'hc',
      args: [
        'ls',
        '--all',
        '--json',
        '--label',
        'genba=true',
        '--label',
        'genba_workspace=genba:my-proj-abc123:cell-1',
      ],
      cwd: '/repo',
    });
  });

  it('succeeds silently when hc is missing', async () => {
    const processes: ProcessPort = {
      ...createProcessAdapter(),
      run: async () => {
        throw new Error('ENOENT: hc not found');
      },
    };
    const port = createHerdrWorkspaces({
      process: processes,
      repoRoot: '/repo',
    });

    await expect(port.remove('genba:proj:cell-1')).resolves.toBeUndefined();
  });

  it('succeeds silently when hc ls fails or returns invalid JSON', async () => {
    const failed = hcWith([], () => ({
      exitCode: 1,
      stdout: '',
      stderr: 'daemon down',
    }));
    const invalid = hcWith([], () => ({
      exitCode: 0,
      stdout: 'not json',
      stderr: '',
    }));

    await expect(
      failed.port.remove('genba:proj:cell-1'),
    ).resolves.toBeUndefined();
    await expect(
      invalid.port.remove('genba:proj:cell-1'),
    ).resolves.toBeUndefined();
  });

  it('continues cleaning up remaining terminals when kill or rm fails', async () => {
    const { port, calls } = hcWith(
      [
        {
          address: 't1',
          state: 'live',
          labels: { genba: 'true', genba_workspace: 'genba:proj:cell-1' },
        },
        {
          address: 't2',
          state: 'finished',
          labels: { genba: 'true', genba_workspace: 'genba:proj:cell-1' },
        },
      ],
      (_command, args) => {
        if (args[0] === 'kill' && args[1] === 't1') {
          return { exitCode: 1, stdout: '', stderr: 'already exited' };
        }
        if (args[0] === 'rm' && args[1] === 't1') {
          throw new Error('hc rm crashed');
        }
        return undefined;
      },
    );

    await expect(port.remove('genba:proj:cell-1')).resolves.toBeUndefined();

    expect(calls.map((call) => call.args)).toEqual([
      [
        'ls',
        '--all',
        '--json',
        '--label',
        'genba=true',
        '--label',
        'genba_workspace=genba:proj:cell-1',
      ],
      ['kill', 't1'],
      ['rm', 't1'],
      ['rm', 't2'],
    ]);
  });
});
