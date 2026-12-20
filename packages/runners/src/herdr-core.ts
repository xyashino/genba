import { spawn } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import type { ProcessPort } from '@repo/host/ports/process.port';
import type { RunHandle, RunnerPort, RunSpec } from './runner.port.ts';
import { childEnvOf } from './child-env.ts';
import type { PaneSpec } from './pane-exec.ts';

const HC = 'hc';
const POLL_MS = 200;
const FALLBACK_POLL_MS = 500;
const RECONNECT_BASE_MS = 200;
const RECONNECT_MAX_MS = 5_000;
const PID_WAIT_MS = 10_000;
const KILL_AFTER_MS = 5_000;
const LOG_LINES = '500';
const LOST_EXIT = -1;
const MAX_NAME_LEN = 32;
const MAX_LABEL_LEN = 64;
const EVENT_ARGS = ['events', '--json', '--label', 'genba=true'] as const;
const EVENT_KINDS = new Set<string>([
  'created',
  'status',
  'turn',
  'finished',
  'lost',
  'restarted',
  'removed',
]);

export type HerdrCoreEventKind =
  'created' | 'status' | 'turn' | 'finished' | 'lost' | 'restarted' | 'removed';

export type HerdrCoreFactEvent = {
  id: string;
  occurredAt: string;
  type: `[FACT]_HERDR_${Uppercase<HerdrCoreEventKind>}`;
  payload: {
    address: string;
    name?: string;
    state?: string;
    status?: string | null;
    turn?: number;
    exitCode?: number | null;
    reason?: string | null;
    seq?: number;
  };
};

export type HerdrCoreDeps = {
  process: ProcessPort;
  repoRoot: string;
  execCommand: readonly string[];
  onEvent?: (event: HerdrCoreFactEvent) => void;
  signal?: AbortSignal;
  openEvents?: (
    args: readonly string[],
    signal: AbortSignal,
  ) => AsyncIterable<string>;
};

type TerminalOutcome = {
  exitCode?: number | null;
  reason?: string | null;
};

type CoreRun = {
  address: string;
  logPath: string;
  specPath: string;
  pidFile: string;
  exitFile: string;
  pid: number;
  aborted: boolean;
  terminal?: TerminalOutcome;
  screenSave?: Promise<void>;
  finishing?: Promise<void>;
};

type ParsedStreamLine =
  | { kind: 'ignore' }
  | { kind: 'heartbeat' }
  | { kind: 'missed' }
  | {
      kind: 'snapshot';
      seq?: number;
      terminals: Array<Record<string, unknown>>;
    }
  | {
      kind: 'event';
      eventKind: HerdrCoreEventKind;
      address: string;
      seq?: number;
      data: Record<string, unknown>;
    };

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const isEventKind = (value: unknown): value is HerdrCoreEventKind =>
  typeof value === 'string' && EVENT_KINDS.has(value);

const asString = (value: unknown): string | undefined =>
  typeof value === 'string' && value.length > 0 ? value : undefined;

const asNullableString = (value: unknown): string | null | undefined =>
  value === null ? null : typeof value === 'string' ? value : undefined;

const asNumber = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined;

const asNullableNumber = (value: unknown): number | null | undefined =>
  value === null
    ? null
    : typeof value === 'number' && Number.isFinite(value)
      ? value
      : undefined;

const sanitizeName = (value: string, fallback: string): string => {
  const cleaned = value
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-_]+|[-_]+$/g, '')
    .slice(0, MAX_NAME_LEN)
    .replace(/[-_]+$/g, '');
  return cleaned.length > 0 ? cleaned : fallback;
};

const sanitizeLabel = (value: string): string =>
  value
    .replace(/[^A-Za-z0-9._:/-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX_LABEL_LEN);

const paneSpecOf = (
  spec: RunSpec,
  pidFile: string,
  exitFile: string,
): PaneSpec => ({
  cwd: spec.cwd,
  env: childEnvOf(spec.env, spec.inherit, process.env, spec.protectedPrefixes),
  command: spec.command,
  args: [...spec.args],
  pidFile,
  exitFile,
});

const cleanupFiles = (...paths: string[]): void => {
  for (const path of paths) rmSync(path, { force: true });
};

const numberIn = (file: string): number | undefined => {
  if (!existsSync(file)) return undefined;
  const value = Number.parseInt(readFileSync(file, 'utf8'), 10);
  return Number.isNaN(value) ? undefined : value;
};

const within = async <T>(
  read: () => T | undefined,
  limitMs: number,
): Promise<T | undefined> => {
  for (let waited = 0; ; waited += POLL_MS) {
    const value = read();
    if (value !== undefined || waited >= limitMs) return value;
    await sleep(POLL_MS);
  }
};

const parseAddress = (output: string): string => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(output);
  } catch {
    throw new Error('hc run returned invalid JSON');
  }
  if (!isRecord(parsed)) {
    throw new Error('hc run returned no address');
  }
  const address = asString(parsed['address']);
  if (address === undefined) {
    throw new Error('hc run returned no address');
  }
  return address;
};

const parseStreamLine = (line: string): ParsedStreamLine => {
  const trimmed = line.trim();
  if (!trimmed.startsWith('{')) return { kind: 'ignore' };
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return { kind: 'ignore' };
  }
  if (!isRecord(parsed)) return { kind: 'ignore' };

  const terminals = parsed['terminals'];
  if (Array.isArray(terminals)) {
    return {
      kind: 'snapshot',
      seq: asNumber(parsed['seq']),
      terminals: terminals.filter(isRecord),
    };
  }

  const method = parsed['method'];
  if (method === 'heartbeat') return { kind: 'heartbeat' };
  if (method === 'missed') return { kind: 'missed' };

  const source =
    method === 'event' && isRecord(parsed['params'])
      ? parsed['params']
      : parsed;
  const type = source['type'];
  if (type === 'heartbeat') return { kind: 'heartbeat' };
  if (type === 'missed') return { kind: 'missed' };
  if (!isEventKind(type)) return { kind: 'ignore' };

  const data = isRecord(source['data']) ? source['data'] : {};
  const address =
    asString(source['terminal']) ??
    asString(source['address']) ??
    asString(data['address']);
  if (address === undefined) return { kind: 'ignore' };

  return {
    kind: 'event',
    eventKind: type,
    address,
    seq: asNumber(source['seq']),
    data,
  };
};

const buildFactEvent = (
  eventKind: HerdrCoreEventKind,
  address: string,
  data: Record<string, unknown>,
  seq?: number,
): HerdrCoreFactEvent => {
  const payload: HerdrCoreFactEvent['payload'] = { address };
  const name = asString(data['name']);
  const state = asString(data['state']);
  const status = asNullableString(data['status']);
  const turn = asNumber(data['turn']);
  const exitCode = asNullableNumber(data['exit_code']);
  const reason = asNullableString(data['reason']);
  if (name !== undefined) payload.name = name;
  if (state !== undefined) payload.state = state;
  if (status !== undefined) payload.status = status;
  if (turn !== undefined) payload.turn = turn;
  if (exitCode !== undefined) payload.exitCode = exitCode;
  if (reason !== undefined) payload.reason = reason;
  if (seq !== undefined) payload.seq = seq;
  return {
    id: crypto.randomUUID(),
    occurredAt: new Date().toISOString(),
    type: `[FACT]_HERDR_${eventKind.toUpperCase()}` as HerdrCoreFactEvent['type'],
    payload,
  };
};

const parseSnapshotJson = (
  output: string,
): { seq?: number; terminals: Array<Record<string, unknown>> } | undefined => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(output);
  } catch {
    return undefined;
  }
  if (!isRecord(parsed) || !Array.isArray(parsed['terminals'])) {
    return undefined;
  }
  return {
    seq: asNumber(parsed['seq']),
    terminals: parsed['terminals'].filter(isRecord),
  };
};

const parseTerminalJson = (
  output: string,
): Record<string, unknown> | undefined => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(output);
  } catch {
    return undefined;
  }
  return isRecord(parsed) ? parsed : undefined;
};

const defaultOpenEvents = (
  repoRoot: string,
  args: readonly string[],
  signal: AbortSignal,
): AsyncIterable<string> => ({
  async *[Symbol.asyncIterator]() {
    if (signal.aborted) return;
    const child = spawn(HC, [...args], {
      cwd: repoRoot,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const onAbort = (): void => {
      child.kill();
    };
    const rl = createInterface({ input: child.stdout });
    const onError = (): void => {
      rl.close();
    };
    signal.addEventListener('abort', onAbort, { once: true });
    child.on('error', onError);
    try {
      for await (const line of rl) {
        if (signal.aborted) break;
        yield line;
      }
    } finally {
      child.off('error', onError);
      signal.removeEventListener('abort', onAbort);
      rl.close();
      if (child.pid !== undefined && child.exitCode === null && !child.killed) {
        child.kill();
      }
    }
  },
});

export const createHerdrCoreRunner = (deps: HerdrCoreDeps): RunnerPort => {
  const processes = deps.process;
  const runs = new Map<string, CoreRun>();
  const waiters = new Set<() => void>();
  const openEvents =
    deps.openEvents ??
    ((args: readonly string[], signal: AbortSignal) =>
      defaultOpenEvents(deps.repoRoot, args, signal));
  let started = 0;
  let finished: string | undefined;
  let streamController: AbortController | undefined;
  let streamHealthy = false;
  let streamStarted = false;
  let tornDown = false;
  let lastSeq = -1;
  let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  let reconnectDelay = RECONNECT_BASE_MS;

  const wakeAll = (): void => {
    for (const wake of [...waiters]) wake();
  };

  const waitForSignal = (timeoutMs?: number): Promise<void> =>
    new Promise((resolve) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const done = (): void => {
        waiters.delete(done);
        if (timer !== undefined) clearTimeout(timer);
        resolve();
      };
      waiters.add(done);
      if (timeoutMs !== undefined) {
        timer = setTimeout(done, timeoutMs);
      }
    });

  const emitEvent = (
    eventKind: HerdrCoreEventKind,
    address: string,
    data: Record<string, unknown>,
    seq?: number,
  ): void => {
    try {
      deps.onEvent?.(buildFactEvent(eventKind, address, data, seq));
    } catch {
      // Best-effort: subscriber errors must not break runner control flow.
    }
  };

  const findRunByAddress = (address: string): CoreRun | undefined => {
    for (const run of runs.values()) {
      if (run.address === address) return run;
    }
    return undefined;
  };

  const markTerminalFinished = (
    address: string,
    data: Record<string, unknown>,
  ): void => {
    const run = findRunByAddress(address);
    if (run === undefined) return;
    run.terminal = {
      exitCode: asNullableNumber(data['exit_code']),
      reason: asNullableString(data['reason']),
    };
    wakeAll();
  };

  const reconcileTerminals = (
    terminals: Array<Record<string, unknown>>,
    seq?: number,
  ): void => {
    if (seq !== undefined && seq > lastSeq) lastSeq = seq;
    for (const terminal of terminals) {
      const address = asString(terminal['address']);
      if (address === undefined) continue;
      if (terminal['state'] === 'finished') {
        markTerminalFinished(address, terminal);
        emitEvent('finished', address, terminal, seq);
      } else if (terminal['status'] !== undefined) {
        emitEvent('status', address, terminal, seq);
      }
    }
  };

  const recoverMissed = async (): Promise<void> => {
    try {
      const result = await processes.run(
        HC,
        ['ls', '--json', '--label', 'genba=true'],
        deps.repoRoot,
      );
      if (result.exitCode !== 0) return;
      const snapshot = parseSnapshotJson(result.stdout);
      if (snapshot === undefined) return;
      reconcileTerminals(snapshot.terminals, snapshot.seq);
    } catch {
      // Best-effort: fallback get in wait() handles unreachable snapshot.
    }
  };

  const handleStreamLine = async (line: string): Promise<void> => {
    const parsed = parseStreamLine(line);
    if (parsed.kind === 'ignore' || parsed.kind === 'heartbeat') return;
    if (parsed.kind === 'snapshot') {
      reconcileTerminals(parsed.terminals, parsed.seq);
      return;
    }
    if (parsed.kind === 'missed') {
      await recoverMissed();
      return;
    }
    if (parsed.seq !== undefined) {
      if (parsed.seq <= lastSeq) return;
      lastSeq = parsed.seq;
    }
    if (parsed.eventKind === 'finished' || parsed.eventKind === 'lost') {
      markTerminalFinished(parsed.address, parsed.data);
    }
    emitEvent(parsed.eventKind, parsed.address, parsed.data, parsed.seq);
  };

  const teardownStream = (): void => {
    tornDown = true;
    streamHealthy = false;
    streamStarted = false;
    if (reconnectTimer !== undefined) {
      clearTimeout(reconnectTimer);
      reconnectTimer = undefined;
    }
    streamController?.abort();
    streamController = undefined;
    wakeAll();
  };

  const scheduleReconnect = (): void => {
    if (tornDown || deps.signal?.aborted || reconnectTimer !== undefined) {
      return;
    }
    const delay = reconnectDelay;
    reconnectDelay = Math.min(reconnectDelay * 2, RECONNECT_MAX_MS);
    reconnectTimer = setTimeout(() => {
      reconnectTimer = undefined;
      if (tornDown || deps.signal?.aborted) return;
      streamStarted = false;
      ensureStream(true);
    }, delay);
  };

  const ensureStream = (isReconnect = false): void => {
    if (tornDown || streamStarted || deps.signal?.aborted) return;
    streamStarted = true;
    const controller = new AbortController();
    streamController = controller;
    if (!isReconnect) streamHealthy = true;
    void (async () => {
      try {
        for await (const line of openEvents(EVENT_ARGS, controller.signal)) {
          if (controller.signal.aborted || tornDown) break;
          reconnectDelay = RECONNECT_BASE_MS;
          streamHealthy = true;
          await handleStreamLine(line);
        }
      } catch {
        // Stream failed; wait() falls back to bounded hc get and reconnects.
      } finally {
        if (streamController === controller) {
          streamHealthy = false;
          streamController = undefined;
          wakeAll();
          if (!controller.signal.aborted && !tornDown) {
            scheduleReconnect();
          }
        }
      }
    })();
  };

  if (deps.signal !== undefined) {
    if (deps.signal.aborted) {
      tornDown = true;
    } else {
      deps.signal.addEventListener('abort', teardownStream, { once: true });
    }
  }

  const hc = async (args: string[]): Promise<string> => {
    const result = await processes.run(HC, args, deps.repoRoot);
    if (result.exitCode !== 0) {
      throw new Error(`hc ${args[0] ?? 'run'} failed: ${result.stderr.trim()}`);
    }
    return result.stdout;
  };

  const killTerminal = async (address: string): Promise<void> => {
    try {
      await processes.run(HC, ['kill', address], deps.repoRoot);
    } catch {
      // Best-effort: terminal may already be gone.
    }
  };

  const removeTerminal = async (address: string): Promise<void> => {
    try {
      await processes.run(HC, ['rm', address], deps.repoRoot);
    } catch {
      // Best-effort: failing to remove a finished terminal must not fail delivery.
    }
  };

  const checkFallbackTerminal = async (run: CoreRun): Promise<void> => {
    try {
      const result = await processes.run(
        HC,
        ['get', '--json', run.address],
        deps.repoRoot,
      );
      if (result.exitCode !== 0) return;
      const terminal = parseTerminalJson(result.stdout);
      if (terminal?.['state'] === 'finished') {
        markTerminalFinished(run.address, terminal);
      }
    } catch {
      // Best-effort: next fallback tick or process exit resolves wait().
    }
  };

  const saveScreen = (run: CoreRun, refresh = false): Promise<void> => {
    if (!refresh && run.screenSave !== undefined) return run.screenSave;
    const capture = (async () => {
      try {
        const screen = await processes.run(
          HC,
          ['read', '--lines', LOG_LINES, run.address],
          deps.repoRoot,
        );
        if (screen.exitCode === 0 && screen.stdout.trim().length > 0) {
          writeFileSync(run.logPath, screen.stdout);
        }
      } catch {
        // Best-effort: a closed or failing terminal must not reject wait or abort.
      }
    })();
    run.screenSave = capture;
    return capture;
  };

  const groupGone = async (pid: number): Promise<boolean> =>
    (await within(
      () => (processes.isGroupAlive(pid) ? undefined : true),
      KILL_AFTER_MS,
    )) ?? false;

  const stopGroup = async (pid: number): Promise<boolean> => {
    if (!processes.isGroupAlive(pid)) return true;
    processes.signalGroup(pid, 'SIGTERM');
    if (await groupGone(pid)) return true;
    processes.signalGroup(pid, 'SIGKILL');
    return groupGone(pid);
  };

  return {
    start: async (spec: RunSpec): Promise<RunHandle> => {
      if (spec.pane === undefined) {
        throw new Error('a herdr-core run needs a pane');
      }
      if (!deps.signal?.aborted) {
        tornDown = false;
        ensureStream();
      }
      started += 1;
      const id = `hc-${started}`;
      const stepDir = dirname(spec.logPath);
      mkdirSync(stepDir, { recursive: true });
      const specPath = join(stepDir, `${id}-${process.pid}.json`);
      const exitFile = `${specPath}.exit`;
      const pidFile = `${specPath}.pid`;
      cleanupFiles(exitFile, pidFile);
      writeFileSync(
        specPath,
        JSON.stringify(paneSpecOf(spec, pidFile, exitFile)),
        { mode: 0o600 },
      );
      if (finished !== undefined) {
        const stale = finished;
        finished = undefined;
        await removeTerminal(stale);
      }
      const name = sanitizeName(spec.pane.tab, id);
      const args = [
        'run',
        '--bg',
        '--json',
        '--no-parent',
        '--no-notify',
        '--cwd',
        spec.cwd,
        '--name',
        name,
        '--label',
        'genba=true',
        '--label',
        `genba_tab=${sanitizeLabel(spec.pane.tab)}`,
        '--label',
        `genba_workspace=${sanitizeLabel(spec.pane.workspace)}`,
        '--',
        ...deps.execCommand,
        specPath,
      ];
      let address: string | undefined;
      let pid: number | undefined;
      try {
        address = parseAddress(await hc(args));
        pid = await within(() => numberIn(pidFile), PID_WAIT_MS);
        if (pid === undefined) {
          throw new Error('the hc terminal did not start the agent');
        }
      } catch (error) {
        if (address !== undefined) {
          await killTerminal(address);
          await removeTerminal(address);
        }
        cleanupFiles(specPath, pidFile, exitFile);
        throw error;
      }
      runs.set(id, {
        address,
        logPath: spec.logPath,
        specPath,
        pidFile,
        exitFile,
        pid,
        aborted: false,
      });
      return { id, pid, marker: specPath };
    },
    abort: async (handle) => {
      const run = runs.get(handle.id);
      if (run === undefined) return true;
      run.aborted = true;
      wakeAll();
      const wasAlive = processes.isGroupAlive(run.pid);
      let stopped = false;
      const finishing = (async () => {
        await killTerminal(run.address);
        stopped = await stopGroup(run.pid);
        await saveScreen(run, wasAlive);
      })();
      run.finishing = finishing;
      await finishing;
      if (stopped) {
        finished = run.address;
        cleanupFiles(run.specPath, run.pidFile, run.exitFile);
        runs.delete(handle.id);
      }
      return stopped;
    },
    wait: async (handle) => {
      const run = runs.get(handle.id);
      if (run === undefined) throw new Error(`unknown run ${handle.id}`);
      for (;;) {
        const code = numberIn(run.exitFile);
        if (code !== undefined) {
          if (run.finishing !== undefined) await run.finishing;
          await saveScreen(run);
          return { exitCode: code };
        }
        if (run.terminal !== undefined) {
          if (run.finishing !== undefined) await run.finishing;
          await saveScreen(run);
          return { exitCode: run.terminal.exitCode ?? LOST_EXIT };
        }
        const gone = !processes.isAlive(run.pid);
        if (gone || run.aborted) {
          if (run.finishing !== undefined) await run.finishing;
          await saveScreen(run);
          return { exitCode: LOST_EXIT };
        }
        if (streamHealthy && !tornDown) {
          await waitForSignal();
        } else {
          await checkFallbackTerminal(run);
          if (run.terminal !== undefined || run.aborted) continue;
          if (numberIn(run.exitFile) !== undefined) continue;
          if (!processes.isAlive(run.pid)) continue;
          await waitForSignal(FALLBACK_POLL_MS);
        }
      }
    },
    closeFinished: async () => {
      if (finished !== undefined) {
        const address = finished;
        finished = undefined;
        await removeTerminal(address);
      }
      if (runs.size === 0) teardownStream();
    },
  };
};
