// Vitest global setup: one temp root per run, so no test leaves files in a shared /tmp.
// A signal skips Vitest's teardown and leaves workers running, so the handler stops this run's
// processes first, otherwise a worker recreates the root it is still writing to.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const SIGNALS = ['SIGINT', 'SIGTERM'] as const;

type SignalListener = (signal: NodeJS.Signals) => void;
type ProcessEntry = { pid: number; ppid: number; args: string };

const processTable = (): ProcessEntry[] => {
  let table: string;
  try {
    table = execFileSync('ps', ['-axww', '-o', 'pid=,ppid=,args='], {
      encoding: 'utf8',
    });
  } catch {
    return [];
  }
  return table
    .split('\n')
    .map((line) => line.trim().split(/\s+/))
    .filter(([pid]) => Number(pid) > 0)
    .map(([pid, ppid, ...args]) => ({
      pid: Number(pid),
      ppid: Number(ppid),
      args: args.join(' '),
    }));
};

const runProcesses = (root: string, table: ProcessEntry[]): number[] => {
  const children: number[] = [process.pid];
  for (let index = 0; index < children.length; index++) {
    for (const entry of table) {
      if (entry.ppid === children[index]) children.push(entry.pid);
    }
  }
  return table
    .filter(
      (entry) => children.includes(entry.ppid) || entry.args.includes(root),
    )
    .map((entry) => entry.pid)
    .filter((pid) => pid !== process.pid);
};

const removeRun = (root: string): void => {
  for (const pid of runProcesses(root, processTable())) {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // Already exited between the listing and the kill.
    }
  }
  rmSync(root, { recursive: true, force: true });
};

const listenForSignals = (listener: SignalListener): (() => void) => {
  for (const signal of SIGNALS) process.on(signal, listener);
  return () => {
    for (const signal of SIGNALS) process.off(signal, listener);
  };
};

export default function setup(): () => void {
  const root = mkdtempSync(join(tmpdir(), 'genba-run-'));
  process.env['TMPDIR'] = root;
  const stopListening = listenForSignals((signal) => {
    stopListening();
    removeRun(root);
    process.kill(process.pid, signal);
  });
  return () => {
    stopListening();
    removeRun(root);
  };
}
