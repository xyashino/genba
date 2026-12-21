import { spawn } from 'node:child_process';
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';

export const HC_STATE_ENV = 'FAKE_HC_STATE';

const EVENTS_POLL_MS = 50;
const LOCK_RETRY_MS = 5;
const DEFAULT_READ_LINES = 500;

type FakeTerminal = {
  address: string;
  name?: string;
  cwd: string;
  labels: Record<string, string>;
  pid: number;
  state: 'live' | 'finished';
  logPath: string;
};

type FakeHcState = {
  nextId: number;
  seq: number;
  terminals: FakeTerminal[];
};

const isAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

const withState = <T>(statePath: string, run: (state: FakeHcState) => T): T => {
  mkdirSync(dirname(statePath), { recursive: true });
  const lockPath = `${statePath}.lock`;
  for (;;) {
    try {
      closeSync(openSync(lockPath, 'wx'));
      break;
    } catch {
      Bun.sleepSync(LOCK_RETRY_MS);
    }
  }
  try {
    const state: FakeHcState = existsSync(statePath)
      ? (JSON.parse(readFileSync(statePath, 'utf8')) as FakeHcState)
      : { nextId: 1, seq: 0, terminals: [] };
    for (const term of state.terminals) {
      if (term.state === 'live' && !isAlive(term.pid)) {
        term.state = 'finished';
      }
    }
    const result = run(state);
    writeFileSync(statePath, JSON.stringify(state));
    return result;
  } finally {
    try {
      unlinkSync(lockPath);
    } catch {
      // Lock file may already be gone.
    }
  }
};

const matchesLabels = (
  term: FakeTerminal,
  filters: readonly [string, string][],
): boolean => filters.every(([k, v]) => term.labels[k] === v);

const parseLabels = (args: readonly string[]): [string, string][] => {
  const filters: [string, string][] = [];
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--label' && i + 1 < args.length) {
      const raw = args[(i += 1)]!;
      const eq = raw.indexOf('=');
      if (eq > 0) filters.push([raw.slice(0, eq), raw.slice(eq + 1)]);
    }
  }
  return filters;
};

const printJson = (value: unknown): void => {
  process.stdout.write(`${JSON.stringify(value)}\n`);
};

const lastPositional = (
  args: readonly string[],
  valuedFlags: ReadonlySet<string>,
): string | undefined => {
  let result: string | undefined;
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i]!;
    if (valuedFlags.has(arg)) {
      i += 1;
      continue;
    }
    if (arg.startsWith('-')) continue;
    result = arg;
  }
  return result;
};

const runCli = (): void => {
  const args = process.argv.slice(3);
  const sub = args[0];

  if (sub === '--version' || sub === '-V') {
    process.stdout.write('hc 0.1.0-fake\n');
    return;
  }

  if (sub === 'server' && args[1] === 'status') {
    printJson({
      core: { id: 'fake-hc' },
      pid: process.pid,
      keeps_running_after_logout: true,
    });
    return;
  }

  const statePath = process.env[HC_STATE_ENV];
  if (!statePath) {
    process.stderr.write(`missing ${HC_STATE_ENV}\n`);
    process.exit(1);
  }

  if (sub === 'ls') {
    const includeAll = args.includes('--all');
    const filters = parseLabels(args);
    const terminals = withState(statePath, (state) =>
      state.terminals
        .filter(
          (term) =>
            (includeAll || term.state === 'live') &&
            matchesLabels(term, filters),
        )
        .map((term) => ({
          address: term.address,
          name: term.name,
          cwd: term.cwd,
          state: term.state,
          turn: 0,
        })),
    );
    printJson({ terminals, hidden_finished: 0, machines: [] });
    return;
  }

  if (sub === 'run') {
    const sep = args.indexOf('--');
    const flagArgs = sep === -1 ? args.slice(1) : args.slice(1, sep);
    const cmdArgv = sep === -1 ? [] : args.slice(sep + 1);
    let cwd = process.cwd();
    let name: string | undefined;
    const labels: Record<string, string> = {};
    for (let i = 0; i < flagArgs.length; i += 1) {
      const arg = flagArgs[i]!;
      if (arg === '--cwd' && i + 1 < flagArgs.length) {
        cwd = flagArgs[(i += 1)]!;
      } else if (arg === '--name' && i + 1 < flagArgs.length) {
        name = flagArgs[(i += 1)]!;
      } else if (arg === '--label' && i + 1 < flagArgs.length) {
        const raw = flagArgs[(i += 1)]!;
        const eq = raw.indexOf('=');
        if (eq > 0) labels[raw.slice(0, eq)] = raw.slice(eq + 1);
      }
    }
    if (cmdArgv.length === 0) {
      process.stderr.write('hc run: missing command\n');
      process.exit(1);
    }
    const address = withState(statePath, (state) => {
      const addr = `t${state.nextId}`;
      state.nextId += 1;
      const logPath = join(dirname(statePath), `hc-${addr}.log`);
      const logFd = openSync(logPath, 'a');
      const child = spawn(cmdArgv[0]!, cmdArgv.slice(1), {
        cwd,
        detached: true,
        stdio: ['ignore', logFd, logFd],
      });
      closeSync(logFd);
      child.unref();
      state.terminals.push({
        address: addr,
        name,
        cwd,
        labels,
        pid: child.pid ?? 0,
        state: 'live',
        logPath,
      });
      return addr;
    });
    printJson({ address });
    return;
  }

  if (sub === 'get') {
    const addr = lastPositional(args.slice(1), new Set());
    const term = withState(statePath, (state) =>
      state.terminals.find((t) => t.address === addr),
    );
    if (term === undefined) {
      process.stderr.write(`no terminal ${addr ?? ''}\n`);
      process.exit(1);
    }
    printJson({
      address: term.address,
      name: term.name,
      cwd: term.cwd,
      state: term.state,
      exit_code: term.state === 'finished' ? 0 : null,
      turn: 0,
    });
    return;
  }

  if (sub === 'read') {
    const addr = lastPositional(args.slice(1), new Set(['--lines']));
    const linesIdx = args.indexOf('--lines');
    const maxLines =
      linesIdx !== -1 && linesIdx + 1 < args.length
        ? Number.parseInt(args[linesIdx + 1]!, 10) || DEFAULT_READ_LINES
        : DEFAULT_READ_LINES;
    const term = withState(statePath, (state) =>
      state.terminals.find((t) => t.address === addr),
    );
    if (term !== undefined && existsSync(term.logPath)) {
      const lines = readFileSync(term.logPath, 'utf8').split('\n');
      process.stdout.write(lines.slice(-maxLines).join('\n'));
    }
    return;
  }

  if (sub === 'send') {
    const positional: string[] = [];
    for (let i = 1; i < args.length; i += 1) {
      const arg = args[i]!;
      if (arg === '--if' || arg === '--timeout') {
        i += 1;
        continue;
      }
      if (arg.startsWith('-')) continue;
      positional.push(arg);
    }
    const addr = positional[0];
    const ok = withState(statePath, (state) => {
      const term = state.terminals.find((t) => t.address === addr);
      return term !== undefined && term.state === 'live';
    });
    printJson({ ok, sent: ok });
    if (!ok) process.exit(1);
    return;
  }

  if (sub === 'interrupt') {
    const addr = lastPositional(args.slice(1), new Set(['--timeout']));
    const ok = withState(statePath, (state) => {
      const term = state.terminals.find((t) => t.address === addr);
      return term !== undefined && term.state === 'live';
    });
    printJson({ ok, stopped: ok });
    if (!ok) process.exit(1);
    return;
  }

  if (sub === 'kill') {
    const addr = lastPositional(args.slice(1), new Set());
    withState(statePath, (state) => {
      const term = state.terminals.find((t) => t.address === addr);
      if (term === undefined) return;
      if (term.pid > 0) {
        try {
          process.kill(-term.pid, 'SIGTERM');
        } catch {
          try {
            process.kill(term.pid, 'SIGTERM');
          } catch {
            // Process already exited.
          }
        }
      }
      term.state = 'finished';
    });
    return;
  }

  if (sub === 'rm') {
    const addr = lastPositional(args.slice(1), new Set());
    withState(statePath, (state) => {
      state.terminals = state.terminals.filter((t) => t.address !== addr);
    });
    return;
  }

  if (sub === 'events') {
    const filters = parseLabels(args);
    const seenState = new Map<string, 'live' | 'finished'>();
    let seq = 0;
    const snapshot = withState(statePath, (state) => {
      const matching = state.terminals.filter((t) => matchesLabels(t, filters));
      for (const term of matching) seenState.set(term.address, term.state);
      return matching.map((t) => ({ address: t.address, state: t.state }));
    });
    printJson({ seq, terminals: snapshot });
    const timer = setInterval(() => {
      const current = withState(statePath, (state) =>
        state.terminals
          .filter((t) => matchesLabels(t, filters))
          .map((t) => ({ address: t.address, state: t.state })),
      );
      for (const term of current) {
        const prev = seenState.get(term.address);
        if (prev !== term.state) {
          seenState.set(term.address, term.state);
          if (term.state === 'finished') {
            seq += 1;
            printJson({
              jsonrpc: '2.0',
              method: 'event',
              params: {
                seq,
                type: 'finished',
                terminal: term.address,
                data: { reason: 'exited', exit_code: 0, signal: null },
              },
            });
          }
        }
      }
    }, EVENTS_POLL_MS);
    const stop = (): void => {
      clearInterval(timer);
      process.exit(0);
    };
    process.on('SIGTERM', stop);
    process.on('SIGINT', stop);
    return;
  }

  process.stderr.write(`fake-hc: unknown command ${sub ?? ''}\n`);
  process.exit(1);
};

if (process.argv[2] === 'hc') {
  runCli();
}
