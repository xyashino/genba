// Opt-in check of installed agent and forge CLIs. Not part of `bun run test` or `ci:verify`.
import { execFileSync, spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
  mkdirSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRunnerCatalog } from '../src/adapters/runners/catalog.ts';

const PROMPT_FILE = '.cell/build/prompt.md';
const PROBE_NAME = 'cli-probe';
const QUICK_TIMEOUT_MS = 30_000;
const LIVE_TIMEOUT_MS = 15 * 60_000;
const GIT_IDENTITY = [
  '-c',
  'user.name=verify-cli',
  '-c',
  'user.email=verify-cli@example.invalid',
];
const LIVE = process.argv.includes('--live');
const GENBA = process.env.GENBA_BIN ?? 'genba';
const GH_LIST_FIELDS = {
  pr: 'number,url,isDraft,title,body',
  issue: 'number,url,title,body',
} as const;
const catalog = createRunnerCatalog();
const probeOrder = [
  '---',
  `title: Probe ${PROBE_NAME}`,
  `line: ${PROBE_NAME}`,
  'priority: high',
  '---',
  '',
  '## Objective',
  '',
  'Create `probe.txt` at the repo root containing the single line `ok`.',
  '',
  '## Requirements',
  '',
  '- Do nothing else.',
  '- Commit nothing.',
  '',
].join('\n');

type Status = 'pass' | 'fail' | 'skip';
type Result = { label: string; status: Status; detail: string };

const runCapture = (command: string, args: readonly string[]) =>
  spawnSync(command, args, {
    cwd: process.cwd(),
    encoding: 'utf8',
    timeout: QUICK_TIMEOUT_MS,
  });

const isOnPath = (command: string): boolean =>
  runCapture(command, ['--version']).error === undefined;

const versionOf = (command: string): string => {
  const { stdout, stderr } = runCapture(command, ['--version']);
  return (stdout || stderr).trim().split('\n')[0] ?? 'unknown version';
};

const helpOf = (command: string): string => {
  const { stdout, stderr } = runCapture(command, ['--help']);
  return `${stdout}${stderr}`;
};

const undeclaredFlag = (argv: string[], help: string): string | undefined => {
  const declared = new Set(help.split(/[\s,|[\]()=]+/));
  return argv.find(
    (token) => /^--?[A-Za-z]/.test(token) && !declared.has(token),
  );
};

const argvOf = (
  name: string,
  permission: 'read' | 'write',
  headless: boolean,
) => {
  const line = catalog.commandLine(name, PROMPT_FILE, { permission, headless });
  return line === undefined ? [] : [line.command, ...line.args];
};

const argvResult = (name: string, command: string): Result => {
  const help = helpOf(command);
  for (const permission of ['read', 'write'] as const) {
    for (const headless of [true, false]) {
      const flag = undeclaredFlag(argvOf(name, permission, headless), help);
      if (flag !== undefined) {
        return {
          label: name,
          status: 'fail',
          detail: `${permission} ${headless ? 'headless' : 'interactive'}: ${flag} is not in ${command} --help`,
        };
      }
    }
  }
  return {
    label: name,
    status: 'pass',
    detail: `${versionOf(command)}: argv uses only flags from --help`,
  };
};

const probeLine = (runner: string, model: string | undefined): string =>
  [
    `name: ${PROBE_NAME}`,
    'description: One builder station for live CLI verification',
    'operators:',
    '  builder:',
    '    profile: builder',
    `    runner: ${runner}`,
    ...(model === undefined ? [] : [`    model: ${model}`]),
    '    timeout: 10m',
    '    permission: write',
    'stations:',
    '  - id: build',
    '    kind: operator',
    '    operator: builder',
    '    inputs: []',
    'deliver:',
    '  commit: build.commit',
    '  report: build.report',
    '  to: branch',
    '',
  ].join('\n');

const genbaFiles = (root: string, fileName: string): string[] => {
  const state = join(root, '.genba-local');
  if (!existsSync(state)) return [];
  return readdirSync(state, { recursive: true, encoding: 'utf8' })
    .filter((entry) => entry.endsWith(fileName))
    .map((entry) => readFileSync(join(state, entry), 'utf8'));
};

const remoteOf = (dir: string): string => `${dir}-origin.git`;

const writeProbeRepo = (
  dir: string,
  runner: string,
  model: string | undefined,
) => {
  writeFileSync(join(dir, 'README.md'), 'hello\n');
  execFileSync('git', ['init', '-q'], { cwd: dir });
  execFileSync('git', ['add', 'README.md'], { cwd: dir });
  execFileSync('git', [...GIT_IDENTITY, 'commit', '-qm', 'chore: init'], {
    cwd: dir,
  });
  execFileSync('git', ['init', '-q', '--bare', remoteOf(dir)]);
  execFileSync('git', ['remote', 'add', 'origin', remoteOf(dir)], { cwd: dir });
  execFileSync('git', ['push', '-q', '-u', 'origin', 'HEAD'], { cwd: dir });
  execFileSync(GENBA, ['init'], { cwd: dir, stdio: 'pipe' });
  writeFileSync(
    join(dir, '.genba', 'lines', `${PROBE_NAME}.yml`),
    probeLine(runner, model),
  );
  mkdirSync(join(dir, 'orders'), { recursive: true });
  writeFileSync(join(dir, 'orders', `${PROBE_NAME}.md`), probeOrder);
};

const liveResult = (name: string, model: string | undefined): Result => {
  const dir = mkdtempSync(join(tmpdir(), `genba-verify-${name}-`));
  try {
    writeProbeRepo(dir, name, model);
  } catch (error) {
    return {
      label: `${name} live`,
      status: 'fail',
      detail: `setup: ${String(error)} (${dir})`,
    };
  }
  const run = spawnSync(
    GENBA,
    ['run', join('orders', `${PROBE_NAME}.md`), '--once'],
    { cwd: dir, stdio: 'ignore', timeout: LIVE_TIMEOUT_MS },
  );
  const exitOk = run.error === undefined && run.status === 0;
  const exit =
    run.error !== undefined
      ? run.error.message
      : `exit ${run.status ?? run.signal}`;
  const delivered = genbaFiles(dir, 'summary.md').some((text) =>
    /^outcome: delivered$/m.test(text),
  );
  const report = genbaFiles(dir, 'step.log')
    .map((log) => catalog.parseOutput(name, log))
    .find((found) => found?.usage !== undefined);
  const usage = report?.usage;
  const sessionId = report?.session?.id;
  if (!exitOk || !delivered || usage === undefined || sessionId === undefined) {
    return {
      label: `${name} live`,
      status: 'fail',
      detail: `genba run ${exit}; delivered: ${delivered}, usage parsed: ${usage !== undefined}, session id: ${sessionId !== undefined} (kept ${dir})`,
    };
  }
  rmSync(dir, { recursive: true, force: true });
  rmSync(remoteOf(dir), { recursive: true, force: true });
  return {
    label: `${name} live`,
    status: 'pass',
    detail: `delivered, session ${sessionId}, ${usage.inputTokens} in / ${usage.outputTokens} out tokens`,
  };
};

const ghListResult = (kind: keyof typeof GH_LIST_FIELDS): Result => {
  const { status, stderr } = runCapture('gh', [
    kind,
    'list',
    '--limit',
    '1',
    '--json',
    GH_LIST_FIELDS[kind],
  ]);
  const firstLine = stderr.trim().split('\n')[0] ?? 'gh failed';
  return {
    label: `gh ${kind} list`,
    status: status === 0 ? 'pass' : 'fail',
    detail: status === 0 ? 'read-only, fields accepted' : firstLine,
  };
};

const forgeResults = (): Result[] => {
  if (!isOnPath('gh'))
    return [
      { label: 'gh', status: 'skip', detail: 'not installed: unverified' },
    ];
  return [
    ghListResult('pr'),
    ghListResult('issue'),
    isOnPath('glab')
      ? {
          label: 'glab',
          status: 'skip',
          detail: 'installed, not verified by this script',
        }
      : { label: 'glab', status: 'skip', detail: 'not installed: unverified' },
  ];
};

const runnerResults = async (): Promise<Result[]> => {
  const results: Result[] = [];
  for (const name of catalog.names()) {
    const line = catalog.commandLine(name, PROMPT_FILE, { headless: false });
    const command = line?.command ?? name;
    if (!(await catalog.isInstalled(name))) {
      results.push({
        label: name,
        status: 'skip',
        detail: `${command} not installed: unverified`,
      });
      continue;
    }
    results.push(argvResult(name, command));
    if (LIVE) results.push(liveResult(name, process.env.VERIFY_MODEL));
  }
  return results;
};

const main = async (): Promise<void> => {
  const results = [...(await runnerResults()), ...forgeResults()];
  for (const result of results) {
    console.log(
      `${result.status.padEnd(5)} ${result.label.padEnd(20)} ${result.detail}`,
    );
  }
  process.exitCode = results.some((result) => result.status === 'fail') ? 1 : 0;
};

await main();
