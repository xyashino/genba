import type { ProcessPort } from './ports/process.port.ts';
import type { WorkspacePort } from './ports/workspace.port.ts';

const HC = 'hc';
const MAX_LABEL_LEN = 64;

export type HerdrWorkspaceDeps = {
  process: ProcessPort;
  repoRoot: string;
};

type ListedTerminal = {
  address: string;
  state?: string;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const sanitizeLabel = (value: string): string =>
  value
    .replace(/[^A-Za-z0-9._:/-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX_LABEL_LEN);

const parseTerminals = (output: string): ListedTerminal[] => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(output);
  } catch {
    return [];
  }
  if (!isRecord(parsed) || !Array.isArray(parsed['terminals'])) return [];
  const terminals: ListedTerminal[] = [];
  for (const item of parsed['terminals']) {
    if (!isRecord(item) || typeof item['address'] !== 'string') continue;
    const address = item['address'].trim();
    if (address.length === 0) continue;
    terminals.push({
      address,
      state: typeof item['state'] === 'string' ? item['state'] : undefined,
    });
  }
  return terminals;
};

export const createHerdrWorkspaces = (
  deps: HerdrWorkspaceDeps,
): WorkspacePort => {
  const runBestEffort = async (args: string[]): Promise<void> => {
    try {
      await deps.process.run(HC, args, deps.repoRoot);
    } catch {
      // Best-effort: hc may be absent or the terminal may already be gone.
    }
  };

  return {
    remove: async (label) => {
      const workspace = sanitizeLabel(label);
      if (workspace.length === 0) return;
      let stdout = '';
      try {
        const result = await deps.process.run(
          HC,
          [
            'ls',
            '--all',
            '--json',
            '--label',
            'genba=true',
            '--label',
            `genba_workspace=${workspace}`,
          ],
          deps.repoRoot,
        );
        if (result.exitCode !== 0) return;
        stdout = result.stdout;
      } catch {
        return;
      }
      for (const terminal of parseTerminals(stdout)) {
        if (terminal.state !== 'finished') {
          await runBestEffort(['kill', terminal.address]);
        }
        await runBestEffort(['rm', terminal.address]);
      }
    },
  };
};
