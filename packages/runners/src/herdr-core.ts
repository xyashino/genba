import { spawn } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join } from 'node:path';
import type { ProcessPort } from '@repo/host/ports/process.port';
import type {
  AgentStatus,
  RunHandle,
  RunnerPort,
  RunSpec,
} from './runner.port.ts';
import { childEnvOf } from './child-env.ts';
import type { PaneSpec } from './pane-exec.ts';

const HC = 'hc';
const HERDR_APP = 'herdr-app';
const POLL_MS = 200;
const FALLBACK_POLL_MS = 250;
const RECONNECT_BASE_MS = 100;
const RECONNECT_MAX_MS = 2_000;
const PID_WAIT_MS = 10_000;
const KILL_AFTER_MS = 5_000;
const LOG_LINES = '500';
const LOGS_TAB = 'logs';
const LOST_EXIT = -1;
const MAX_NAME_LEN = 32;
const MAX_LABEL_LEN = 64;
const MAX_FOREGROUND_LEN = 64;
const EVENT_KINDS = new Set<string>([
  'created',
  'status',
  'turn',
  'foreground',
  'finished',
  'lost',
  'restarted',
  'removed',
]);
const TERMINAL_END_KINDS = new Set<string>(['finished', 'removed', 'lost']);
const AGENT_STATUSES = new Set<string>([
  'working',
  'idle',
  'done',
  'blocked',
  'error',
]);

export type HerdrCoreFactKind =
  | 'created'
  | 'status'
  | 'turn'
  | 'foreground'
  | 'finished'
  | 'lost'
  | 'restarted'
  | 'removed';

export type HerdrCoreFactStatus = {
  state: string;
  kind?: string | null;
  msg?: string;
  progress?: number | null;
};

export type HerdrCoreFactPayload = {
  kind: HerdrCoreFactKind;
  address: string;
  state?: string;
  exitCode?: number | null;
  signal?: number | null;
  reason?: string | null;
  status?: HerdrCoreFactStatus;
  turn?: number;
  foreground?: string;
  seq?: number;
};

export type HerdrCoreFactEvent = {
  id: string;
  occurredAt: string;
  type: `[FACT]_HERDR_${Uppercase<HerdrCoreFactKind>}`;
  payload: HerdrCoreFactPayload;
};

export type HerdrCoreEventStream = {
  onLine: (listener: (line: string) => void) => void;
  onClose: (listener: () => void) => void;
  close: () => void;
};

export type HerdrCoreDeps = {
  process: ProcessPort;
  repoRoot: string;
  execCommand: readonly string[];
  onEvent?: (event: HerdrCoreFactEvent) => void;
  signal?: AbortSignal;
  eventStream?: () => HerdrCoreEventStream;
  createId?: () => string;
  now?: () => number;
};

type RunEnd = {
  kind: HerdrCoreFactKind;
  exitCode?: number | null;
};

type CoreRun = {
  address: string;
  logPath: string;
  specPath: string;
  pidFile: string;
  exitFile: string;
  pid: number;
  aborted: boolean;
  ended?: RunEnd;
  turn: number;
  lastStatus?: AgentStatus;
  lastStatusTurn?: number;
  lastStatusMsg?: string;
  onStatus?: RunSpec['onStatus'];
  waiters: Set<() => void>;
  screenSave?: Promise<void>;
  finishing?: Promise<void>;
};

const defaultCreateId = (): string => crypto.randomUUID();
const defaultNow = (): number => Date.now();

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const numberOrNull = (value: unknown): number | null | undefined => {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (value === null) return null;
  return undefined;
};

const stringOrNull = (value: unknown): string | null | undefined => {
  if (typeof value === 'string') return value;
  if (value === null) return null;
  return undefined;
};

const isFactKind = (value: unknown): value is HerdrCoreFactKind =>
  typeof value === 'string' && EVENT_KINDS.has(value);

const isAgentStatus = (value: unknown): value is AgentStatus =>
  typeof value === 'string' && AGENT_STATUSES.has(value);

const agentStatusOf = (
  value: unknown,
): { status: AgentStatus; msg?: string } | undefined => {
  if (isAgentStatus(value)) return { status: value };
  if (!isRecord(value)) return undefined;
  const raw = value['state'] ?? value['status'];
  if (!isAgentStatus(raw)) return undefined;
  const msg = typeof value['msg'] === 'string' ? value['msg'] : undefined;
  return msg !== undefined ? { status: raw, msg } : { status: raw };
};

const recordStatus = (
  run: CoreRun,
  status: AgentStatus,
  msg?: string,
): void => {
  if (run.aborted || run.ended !== undefined) return;
  if (
    run.lastStatus === status &&
    run.lastStatusTurn === run.turn &&
    run.lastStatusMsg === msg
  ) {
    return;
  }
  run.lastStatus = status;
  run.lastStatusTurn = run.turn;
  run.lastStatusMsg = msg;
  run.onStatus?.({
    status,
    turn: run.turn,
    ...(msg !== undefined ? { msg } : {}),
  });
};

const applyTerminalSnapshot = (
  run: CoreRun,
  item: Record<string, unknown>,
): void => {
  if (typeof item['turn'] === 'number' && Number.isFinite(item['turn'])) {
    run.turn = item['turn'];
  }
  if (item['state'] === 'finished') {
    run.ended = {
      kind: 'finished',
      exitCode: numberOrNull(item['exit_code']),
    };
    wakeRun(run);
    return;
  }
  const parsed = agentStatusOf(item['status']);
  if (parsed !== undefined) {
    recordStatus(run, parsed.status, parsed.msg);
  }
};

const statusOf = (value: unknown): HerdrCoreFactStatus | undefined => {
  if (!isRecord(value) || typeof value['state'] !== 'string') return undefined;
  const status: HerdrCoreFactStatus = { state: value['state'] };
  const kind = stringOrNull(value['kind']);
  if (kind !== undefined) status.kind = kind;
  if (typeof value['msg'] === 'string') status.msg = value['msg'];
  const progress = numberOrNull(value['progress']);
  if (progress !== undefined) status.progress = progress;
  return status;
};

const conciseForegroundOf = (
  data: Record<string, unknown>,
): string | undefined => {
  const raw = data['foreground'] ?? data['command'] ?? data['name'];
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (trimmed.length === 0) return undefined;
  const first = splitCommand(trimmed)[0];
  if (first === undefined || first.length === 0) return undefined;
  const name = basename(first).trim().slice(0, MAX_FOREGROUND_LEN);
  return name.length > 0 ? name : undefined;
};

const factPayloadOf = (
  kind: HerdrCoreFactKind,
  address: string,
  data: Record<string, unknown> | undefined,
  seq: number | undefined,
): HerdrCoreFactPayload => {
  const payload: HerdrCoreFactPayload = { kind, address };
  if (seq !== undefined) payload.seq = seq;
  if (data === undefined) return payload;
  if (typeof data['state'] === 'string') payload.state = data['state'];
  const exitCode = numberOrNull(data['exit_code']);
  if (exitCode !== undefined) payload.exitCode = exitCode;
  const signal = numberOrNull(data['signal']);
  if (signal !== undefined) payload.signal = signal;
  const reason = stringOrNull(data['reason']);
  if (reason !== undefined) payload.reason = reason;
  const status =
    statusOf(data['status']) ??
    (kind === 'status' ? statusOf(data) : undefined);
  if (status !== undefined) payload.status = status;
  if (typeof data['turn'] === 'number' && Number.isFinite(data['turn'])) {
    payload.turn = data['turn'];
  }
  if (kind === 'foreground') {
    const foreground = conciseForegroundOf(data);
    if (foreground !== undefined) payload.foreground = foreground;
  }
  return payload;
};

const defaultEventStream = (repoRoot: string): HerdrCoreEventStream => {
  const child = spawn(HC, ['events', '--json', '--label', 'genba=true'], {
    cwd: repoRoot,
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  const lineListeners = new Set<(line: string) => void>();
  const closeListeners = new Set<() => void>();
  let buffer = '';
  let closed = false;

  const notifyClose = (): void => {
    if (closed) return;
    closed = true;
    for (const listener of closeListeners) listener();
  };

  child.stdout?.setEncoding('utf8');
  child.stdout?.on('data', (chunk: string) => {
    if (closed) return;
    buffer += chunk;
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      const trimmed = line.trim();
      if (trimmed.length === 0) continue;
      for (const listener of lineListeners) listener(trimmed);
    }
  });
  child.once('error', notifyClose);
  child.once('close', notifyClose);

  return {
    onLine: (listener) => {
      lineListeners.add(listener);
    },
    onClose: (listener) => {
      closeListeners.add(listener);
    },
    close: () => {
      if (closed) return;
      closed = true;
      child.stdout?.removeAllListeners();
      child.removeAllListeners();
      child.kill('SIGTERM');
    },
  };
};

const wakeRun = (run: CoreRun): void => {
  for (const resolve of run.waiters) resolve();
  run.waiters.clear();
};

const waitForSignal = (run: CoreRun, timeoutMs?: number): Promise<void> =>
  new Promise((resolve) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const done = (): void => {
      if (timer !== undefined) clearTimeout(timer);
      run.waiters.delete(done);
      resolve();
    };
    run.waiters.add(done);
    if (timeoutMs !== undefined) {
      timer = setTimeout(done, timeoutMs);
    }
  });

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

const splitCommand = (command: string): string[] => {
  const tokens: string[] = [];
  let current = '';
  let inToken = false;
  let quote: "'" | '"' | undefined;

  for (let i = 0; i < command.length; i += 1) {
    const ch = command[i]!;
    if (quote === "'") {
      if (ch === "'") {
        quote = undefined;
      } else {
        current += ch;
      }
      continue;
    }
    if (quote === '"') {
      if (ch === '"') {
        quote = undefined;
      } else if (ch === '\\' && i + 1 < command.length) {
        const next = command[i + 1]!;
        if (next === '"' || next === '\\') {
          current += next;
          i += 1;
        } else {
          current += ch;
        }
      } else {
        current += ch;
      }
      continue;
    }
    if (/\s/.test(ch)) {
      if (inToken) {
        tokens.push(current);
        current = '';
        inToken = false;
      }
      continue;
    }
    inToken = true;
    if (ch === "'" || ch === '"') {
      quote = ch;
    } else if (ch === '\\' && i + 1 < command.length) {
      current += command[i + 1]!;
      i += 1;
    } else {
      current += ch;
    }
  }
  if (inToken) tokens.push(current);
  return tokens;
};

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

const parseJsonObject = (
  output: string,
): Record<string, unknown> | undefined => {
  if (output.trim().length === 0) return undefined;
  try {
    const parsed: unknown = JSON.parse(output);
    return typeof parsed === 'object' && parsed !== null
      ? (parsed as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
};

const isBlockedStatus = (value: unknown): boolean =>
  value === 'blocked' || value === 'exited' || value === 'dead';

const isSendAccepted = (stdout: string): boolean => {
  const parsed = parseJsonObject(stdout);
  if (parsed === undefined) return true;
  if (parsed['ok'] === false || parsed['sent'] === false) return false;
  if (parsed['blocked'] === true || parsed['error']) return false;
  return (
    !isBlockedStatus(parsed['status']) && !isBlockedStatus(parsed['state'])
  );
};

const isInterruptAccepted = (stdout: string): boolean => {
  const parsed = parseJsonObject(stdout);
  if (parsed === undefined) return true;
  if (parsed['ok'] === false || parsed['stopped'] === false) return false;
  if (parsed['error']) return false;
  return (
    !isBlockedStatus(parsed['status']) && !isBlockedStatus(parsed['state'])
  );
};

const parseAddress = (output: string): string => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(output);
  } catch {
    throw new Error('hc run returned invalid JSON');
  }
  if (typeof parsed !== 'object' || parsed === null) {
    throw new Error('hc run returned no address');
  }
  const address = (parsed as Record<string, unknown>)['address'];
  if (typeof address !== 'string' || address.length === 0) {
    throw new Error('hc run returned no address');
  }
  return address;
};

export const createHerdrCoreRunner = (deps: HerdrCoreDeps): RunnerPort => {
  const processes = deps.process;
  const createId = deps.createId ?? defaultCreateId;
  const now = deps.now ?? defaultNow;
  const openEventStream =
    deps.eventStream ?? (() => defaultEventStream(deps.repoRoot));
  const runs = new Map<string, CoreRun>();
  const renamedSpaces = new Set<string>();
  let started = 0;
  let finished: string | undefined;
  let activeStream: HerdrCoreEventStream | undefined;
  let streamConnected = false;
  let streamStopped = false;
  let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  let reconnectAttempts = 0;
  let lastSeq = -1;
  let reconciling = false;
  let reconcileAgain = false;

  const findRunByAddress = (address: string): CoreRun | undefined => {
    for (const run of runs.values()) {
      if (run.address === address) return run;
    }
    return undefined;
  };

  const wakeAllRuns = (): void => {
    for (const run of runs.values()) wakeRun(run);
  };

  const emitFact = (
    kind: HerdrCoreFactKind,
    address: string,
    data: Record<string, unknown> | undefined,
    seq: number | undefined,
  ): void => {
    if (deps.onEvent === undefined) return;
    const type =
      `[FACT]_HERDR_${kind.toUpperCase()}` as HerdrCoreFactEvent['type'];
    deps.onEvent({
      id: createId(),
      occurredAt: new Date(now()).toISOString(),
      type,
      payload: factPayloadOf(kind, address, data, seq),
    });
  };

  const reconcileTerminals = (
    terminals: readonly unknown[],
    markMissing = false,
  ): void => {
    const seen = new Set<string>();
    for (const item of terminals) {
      if (!isRecord(item) || typeof item['address'] !== 'string') continue;
      seen.add(item['address']);
      const run = findRunByAddress(item['address']);
      if (run === undefined) continue;
      applyTerminalSnapshot(run, item);
    }
    if (!markMissing) return;
    for (const run of runs.values()) {
      if (run.ended !== undefined || run.aborted) continue;
      if (!seen.has(run.address)) {
        run.ended = { kind: 'lost' };
        wakeRun(run);
      }
    }
  };

  const reconcileSnapshot = async (): Promise<void> => {
    if (reconciling) {
      reconcileAgain = true;
      return;
    }
    reconciling = true;
    try {
      do {
        reconcileAgain = false;
        const result = await processes.run(
          HC,
          ['ls', '--all', '--json', '--label', 'genba=true'],
          deps.repoRoot,
        );
        if (result.exitCode === 0) {
          const parsed = parseJsonObject(result.stdout);
          if (parsed !== undefined && Array.isArray(parsed['terminals'])) {
            reconcileTerminals(parsed['terminals'], true);
          }
        }
      } while (reconcileAgain);
    } catch {
      // Best-effort: snapshot recovery failure must not crash the cell.
    } finally {
      reconciling = false;
    }
  };

  const handleEventLine = (line: string): void => {
    const msg = parseJsonObject(line);
    if (msg === undefined || Array.isArray(msg)) return;
    reconnectAttempts = 0;

    if (Array.isArray(msg['terminals']) && typeof msg['seq'] === 'number') {
      lastSeq = msg['seq'];
      reconcileTerminals(msg['terminals'], false);
      return;
    }

    const method = msg['method'];
    if (method === 'heartbeat') return;

    if (method === 'missed') {
      const params = isRecord(msg['params']) ? msg['params'] : undefined;
      if (params !== undefined && typeof params['seq'] === 'number') {
        lastSeq = Math.max(lastSeq, params['seq']);
      }
      if (params !== undefined && Array.isArray(params['terminals'])) {
        reconcileTerminals(params['terminals'], true);
      } else {
        void reconcileSnapshot();
      }
      return;
    }

    if (method !== 'event' || !isRecord(msg['params'])) return;
    const params = msg['params'];
    const seq =
      typeof params['seq'] === 'number' && Number.isFinite(params['seq'])
        ? params['seq']
        : undefined;
    if (seq !== undefined) {
      if (seq <= lastSeq) return;
      lastSeq = seq;
    }

    const kind = params['type'];
    if (!isFactKind(kind)) return;

    const data = isRecord(params['data']) ? params['data'] : undefined;
    const address =
      typeof params['terminal'] === 'string' && params['terminal'].length > 0
        ? params['terminal']
        : typeof data?.['address'] === 'string' && data['address'].length > 0
          ? data['address']
          : undefined;
    if (address === undefined) return;

    emitFact(kind, address, data, seq);

    const run = findRunByAddress(address);
    if (run !== undefined) {
      if (TERMINAL_END_KINDS.has(kind)) {
        run.ended = {
          kind,
          exitCode: numberOrNull(data?.['exit_code']),
        };
        wakeRun(run);
      } else {
        if (
          typeof data?.['turn'] === 'number' &&
          Number.isFinite(data['turn'])
        ) {
          run.turn = data['turn'];
        }
        if (kind === 'status') {
          const parsed = agentStatusOf(data?.['status']) ?? agentStatusOf(data);
          if (parsed !== undefined) {
            const msg =
              parsed.msg ??
              (typeof data?.['msg'] === 'string' ? data['msg'] : undefined);
            recordStatus(run, parsed.status, msg);
          }
        }
      }
    }
  };

  const clearReconnect = (): void => {
    if (reconnectTimer !== undefined) {
      clearTimeout(reconnectTimer);
      reconnectTimer = undefined;
    }
  };

  const stopEventStream = (): void => {
    streamStopped = true;
    clearReconnect();
    const stream = activeStream;
    activeStream = undefined;
    streamConnected = false;
    stream?.close();
    wakeAllRuns();
  };

  const scheduleReconnect = (): void => {
    if (streamStopped || deps.signal?.aborted || runs.size === 0) return;
    if (reconnectTimer !== undefined) return;
    const delay = Math.min(
      RECONNECT_BASE_MS * 2 ** reconnectAttempts,
      RECONNECT_MAX_MS,
    );
    reconnectAttempts += 1;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = undefined;
      ensureEventStream();
    }, delay);
  };

  const ensureEventStream = (): void => {
    if (deps.signal?.aborted) return;
    if (activeStream !== undefined) return;
    streamStopped = false;
    clearReconnect();
    let stream: HerdrCoreEventStream;
    try {
      stream = openEventStream();
    } catch {
      streamConnected = false;
      scheduleReconnect();
      return;
    }
    activeStream = stream;
    streamConnected = true;
    stream.onLine(handleEventLine);
    stream.onClose(() => {
      if (activeStream !== stream) return;
      activeStream = undefined;
      streamConnected = false;
      wakeAllRuns();
      scheduleReconnect();
    });
  };

  if (deps.signal !== undefined) {
    if (deps.signal.aborted) {
      streamStopped = true;
    } else {
      deps.signal.addEventListener('abort', stopEventStream, { once: true });
    }
  }

  const checkRunDone = (run: CoreRun): { exitCode: number } | undefined => {
    const code = numberIn(run.exitFile);
    if (code !== undefined) return { exitCode: code };
    if (run.ended !== undefined) {
      return {
        exitCode:
          run.ended.kind === 'finished' &&
          typeof run.ended.exitCode === 'number'
            ? run.ended.exitCode
            : LOST_EXIT,
      };
    }
    if (run.aborted || !processes.isAlive(run.pid)) {
      return { exitCode: LOST_EXIT };
    }
    return undefined;
  };

  const pollFallbackGet = async (run: CoreRun): Promise<void> => {
    try {
      const result = await processes.run(
        HC,
        ['get', '--json', run.address],
        deps.repoRoot,
      );
      if (result.exitCode !== 0) return;
      const parsed = parseJsonObject(result.stdout);
      if (parsed !== undefined) {
        applyTerminalSnapshot(run, parsed);
      }
    } catch {
      // Best-effort: fallback probe failure retries on next bounded tick.
    }
  };

  const hc = async (args: string[]): Promise<string> => {
    const result = await processes.run(HC, args, deps.repoRoot);
    if (result.exitCode !== 0) {
      throw new Error(`hc ${args[0] ?? 'run'} failed: ${result.stderr.trim()}`);
    }
    return result.stdout;
  };

  const hasLiveLogsTerminal = async (workspace: string): Promise<boolean> => {
    const result = await processes.run(
      HC,
      [
        'ls',
        '--json',
        '--label',
        'genba=true',
        '--label',
        `genba_workspace=${workspace}`,
        '--label',
        `herdr.tab=${LOGS_TAB}`,
      ],
      deps.repoRoot,
    );
    if (result.exitCode !== 0) return false;
    const parsed = parseJsonObject(result.stdout);
    if (parsed === undefined || !Array.isArray(parsed['terminals'])) {
      return false;
    }
    return parsed['terminals'].some(
      (item) =>
        isRecord(item) &&
        typeof item['address'] === 'string' &&
        (item['state'] === undefined || item['state'] === 'live'),
    );
  };

  const renameSpace = async (workspace: string): Promise<void> => {
    if (renamedSpaces.has(workspace)) return;
    renamedSpaces.add(workspace);
    try {
      await processes.run(
        HERDR_APP,
        ['do', 'space.rename', '--id', workspace, '--name', workspace],
        deps.repoRoot,
      );
    } catch {
      // Best-effort: herdr-app is optional and absent on headless hosts.
    }
  };

  const renameTab = async (tab: string): Promise<void> => {
    try {
      await processes.run(
        HERDR_APP,
        ['do', 'tab.rename', '--id', tab, '--name', tab],
        deps.repoRoot,
      );
    } catch {
      // Best-effort: herdr-app is optional and absent on headless hosts.
    }
  };

  const ensureLogsTerminal = async (
    workspace: string,
    logsCommand: string,
  ): Promise<void> => {
    const logsArgv = splitCommand(logsCommand);
    if (logsArgv.length === 0) return;
    try {
      if (!(await hasLiveLogsTerminal(workspace))) {
        await processes.run(
          HC,
          [
            'run',
            '--bg',
            '--json',
            '--no-parent',
            '--no-notify',
            '--cwd',
            deps.repoRoot,
            '--name',
            sanitizeName(`${workspace}-${LOGS_TAB}`, LOGS_TAB),
            '--label',
            'genba=true',
            '--label',
            `genba_tab=${LOGS_TAB}`,
            '--label',
            `genba_workspace=${workspace}`,
            '--label',
            `herdr.space=${workspace}`,
            '--label',
            `herdr.tab=${LOGS_TAB}`,
            '--label',
            `where=${workspace} / ${LOGS_TAB}`,
            '--',
            ...logsArgv,
          ],
          deps.repoRoot,
        );
      }
      await renameSpace(workspace);
      await renameTab(LOGS_TAB);
    } catch {
      // Best-effort: failing to spawn the logs tab must not block the station run.
    }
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
      ensureEventStream();
      const name = sanitizeName(spec.pane.tab, id);
      const workspace = sanitizeLabel(spec.pane.workspace);
      const tab = sanitizeLabel(spec.pane.tab);
      await ensureLogsTerminal(workspace, spec.pane.logsCommand);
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
        `genba_tab=${tab}`,
        '--label',
        `genba_workspace=${workspace}`,
        '--label',
        `herdr.space=${workspace}`,
        '--label',
        `herdr.tab=${tab}`,
        '--label',
        `where=${workspace} / ${tab}`,
        '--',
        ...deps.execCommand,
        specPath,
      ];
      let address: string | undefined;
      let pid: number | undefined;
      try {
        address = parseAddress(await hc(args));
        await renameSpace(workspace);
        await renameTab(tab);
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
        turn: 0,
        onStatus: spec.onStatus,
        waiters: new Set(),
      });
      return { id, pid, marker: specPath };
    },
    abort: async (handle) => {
      const run = runs.get(handle.id);
      if (run === undefined) return true;
      run.aborted = true;
      wakeRun(run);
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
        const done = checkRunDone(run);
        if (done !== undefined) {
          if (run.finishing !== undefined) await run.finishing;
          await saveScreen(run);
          return done;
        }
        if (streamConnected) {
          await waitForSignal(run);
          continue;
        }
        await pollFallbackGet(run);
        if (checkRunDone(run) !== undefined) continue;
        await waitForSignal(run, FALLBACK_POLL_MS);
      }
    },
    send: async (handle, text, options) => {
      const run = runs.get(handle.id);
      if (run === undefined || run.aborted || !processes.isAlive(run.pid)) {
        return false;
      }
      const args =
        options?.ifStatus !== undefined
          ? ['send', '--json', '--if', options.ifStatus, run.address, text]
          : ['send', '--json', run.address, text];
      try {
        const result = await processes.run(HC, args, deps.repoRoot);
        if (result.exitCode !== 0) return false;
        return isSendAccepted(result.stdout);
      } catch {
        return false;
      }
    },
    interrupt: async (handle) => {
      const run = runs.get(handle.id);
      if (run === undefined || run.aborted || !processes.isAlive(run.pid)) {
        return false;
      }
      try {
        const result = await processes.run(
          HC,
          ['interrupt', '--json', run.address],
          deps.repoRoot,
        );
        if (result.exitCode !== 0) return false;
        return isInterruptAccepted(result.stdout);
      } catch {
        return false;
      }
    },
    closeFinished: async () => {
      if (finished !== undefined) {
        const address = finished;
        finished = undefined;
        await removeTerminal(address);
      }
      if (runs.size === 0) {
        stopEventStream();
      }
    },
  };
};
