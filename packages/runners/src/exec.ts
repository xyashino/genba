import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRunnerCatalog } from './catalog.ts';
import { childEnvOf } from './child-env.ts';
import { createHeadlessRunner } from './headless.ts';
import type {
  ExecResult,
  ExecSpec,
  RunHandle,
  RunnerCatalogPort,
  RunnerMode,
  RunnerPort,
  RunSpec,
} from './runner.port.ts';

const TEMP_PREFIX = 'genba-exec-';
const TIMEOUT_EXIT = -1;

export type ExecDeps = {
  catalog?: RunnerCatalogPort;
  headless?: RunnerPort;
  herdr?: RunnerPort;
  parentEnv?: Readonly<Record<string, string | undefined>>;
};

const resolveRunner = (
  mode: RunnerMode,
  deps: ExecDeps,
  pane: RunSpec['pane'],
): RunnerPort => {
  if (mode === 'headless') return deps.headless ?? createHeadlessRunner();
  if (deps.herdr === undefined) {
    throw new Error('interactive mode requires a herdr runner');
  }
  if (pane === undefined) {
    throw new Error('interactive mode requires a pane');
  }
  return deps.herdr;
};

const waitForExit = async (
  runner: RunnerPort,
  handle: RunHandle,
  timeoutMs: number | undefined,
): Promise<{ exitCode: number; timedOut: boolean }> => {
  if (timeoutMs === undefined || timeoutMs <= 0) {
    const { exitCode } = await runner.wait(handle);
    return { exitCode, timedOut: false };
  }
  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      runner.wait(handle).then(({ exitCode }) => ({
        exitCode,
        timedOut,
      })),
      new Promise<{ exitCode: number; timedOut: boolean }>((resolve) => {
        timer = setTimeout(() => {
          timedOut = true;
          void runner.abort(handle).then(() => {
            resolve({ exitCode: TIMEOUT_EXIT, timedOut: true });
          });
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
};

export const exec = async (
  spec: ExecSpec,
  deps: ExecDeps = {},
): Promise<ExecResult> => {
  const catalog = deps.catalog ?? createRunnerCatalog();
  const mode = spec.mode ?? 'headless';
  if (!catalog.names().includes(spec.runner)) {
    throw new Error(`unknown runner ${spec.runner}`);
  }
  if (!catalog.supportsMode(spec.runner, mode)) {
    throw new Error(`runner ${spec.runner} does not support ${mode} mode`);
  }
  const line = catalog.commandLine(spec.runner, spec.promptFile, {
    model: spec.model,
    permission: spec.permission,
    headless: mode === 'headless',
  });
  if (line === undefined) {
    throw new Error(`cannot build command for ${spec.runner} in ${mode} mode`);
  }
  const runner = resolveRunner(mode, deps, spec.pane);
  const env = childEnvOf(
    spec.env ?? {},
    [...catalog.authEnv(spec.runner), ...(spec.inherit ?? [])],
    deps.parentEnv ?? process.env,
    spec.protectedPrefixes,
  );
  let tempDir: string | undefined;
  let logPath: string;
  if (spec.logPath !== undefined) {
    logPath = spec.logPath;
  } else {
    tempDir = mkdtempSync(join(tmpdir(), TEMP_PREFIX));
    logPath = join(tempDir, 'run.log');
  }
  const runSpec: RunSpec = {
    command: line.command,
    args: line.args,
    cwd: spec.cwd,
    env,
    inherit: [],
    protectedPrefixes: spec.protectedPrefixes,
    logPath,
    ...(spec.pane === undefined ? {} : { pane: spec.pane }),
  };
  const handle = await runner.start(runSpec);
  try {
    const { exitCode, timedOut } = await waitForExit(
      runner,
      handle,
      spec.timeoutMs,
    );
    await runner.abort(handle);
    const output = existsSync(logPath) ? readFileSync(logPath, 'utf8') : '';
    const report = catalog.parseOutput(spec.runner, output) ?? {};
    return {
      exitCode,
      timedOut,
      report,
      output,
      ...(spec.logPath === undefined ? {} : { logPath: spec.logPath }),
    };
  } finally {
    await runner.abort(handle);
    if (tempDir !== undefined)
      rmSync(tempDir, { recursive: true, force: true });
  }
};
