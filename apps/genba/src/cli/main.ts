import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { parseArgs } from 'node:util';
import {
  createForgeRouter,
  createGitAdapter,
  createRunnerCatalog,
} from '@repo/cell/probes';
import { createNodeFs } from '@repo/host/fs/node-fs';
import { selfCommand } from '@repo/host/process/self';
import { createProcessAdapter } from '@repo/host/process/spawn';
import { INCIDENT_RESOLUTIONS } from '@repo/contracts/enums';
import { EXIT } from '../domain/exit-codes.ts';
import { PORT_ENV, portOf } from '@repo/line/runtime-paths';
import {
  ApiError,
  ApiUnreachableError,
} from '@repo/cell/ports/loopback-api.port';
import { runChecks } from './commands/checks.ts';
import { runClean } from './commands/clean.ts';
import { runConfigMigrate } from './commands/config.ts';
import { runScale, runStart, runStop, runWatch } from './commands/daemon.ts';
import { runDoctor } from './commands/doctor.ts';
import { runIncidentList, runIncidentResolve } from './commands/incidents.ts';
import { runInit } from './commands/init.ts';
import {
  runCancel,
  runImport,
  runOrder,
  runQueue,
  runRun,
} from './commands/orders.ts';
import { runSync } from './commands/sync.ts';
import { runStats } from './commands/stats.ts';
import { runTemplatesList, runTemplatesSync } from './commands/templates.ts';
import { runTestPr } from './commands/test.ts';
import { REPO_ENV, runUpdate } from './commands/update.ts';
import { runWatchFull } from './commands/watch-full.ts';
import { runOnce } from '../standalone/main.ts';
import { runRebase } from '../standalone/rebase.ts';
import type { CliDeps } from './context.ts';
import { CliError } from './context.ts';

const SHORT_SHA = 7;

const USAGE = `usage: genba <command>
  --version, -v                print the CLI version and build commit
  init [--force]               detect the repo and write .genba/config.json
  config migrate [--dry-run] [--json]
                               migrate .genba/config.json to the latest configVersion
  doctor [--json]              check config, runners, forge login, daemon
  templates sync [--line <name>] [--prefix <name>] [--dir <path>] [--prune] [--dry-run] [--json]
                               export .genba operators and roles as herdr-core templates
  templates ls [--line <name>] [--prefix <name>] [--dir <path>] [--json]
                               compare synced herdr-core templates against .genba config
  test pr [--json]             open and update a real PR and issue (skips git hooks)
  start [cells]                start the daemon with N cells
  scale <cells>                change the number of cells
  stop                         stop cells and the daemon
  orders import [<path>...]    queue orders/*.md, or the given files and folders
  run <order.md>               queue one order and follow it to the end
  run <order.md> --once [--no-deliver] [--slug <name>] [--line <name>] [--base <ref>]
                               run it here: no daemon, no queue; --no-deliver keeps it local
  queue [--json]               list orders
  sync [--json]                record merged or closed PRs of delivered orders
  rebase [slug|pr] [--line <name>] [--dry-run] [--json]
                               rebase conflicting or behind delivered PRs
  checks [--json]              CI result of each delivered PR
  stats [--json] [--line <name>] [--since <iso|duration>]
                               aggregate job cost, token, duration, and retry stats
  order <slug> [--json]        show one order
  order cancel <slug>          cancel an order
  incident [--all] [--json]    list open incidents
  incident resolve <id> <resolution> [--step <station>] [--diagnosis <text>]
                               resolution: ${INCIDENT_RESOLUTIONS.join('|')}
  watch [--json]               stream daemon events
  watch --full [--clear] [--cell <name>] [--order <slug>]
                               Cell history in detail, then live
  clean [--dry-run] [--json]   remove closed runs and worktrees and branches of
                               closed or merged orders
  update [--repo <path>] [--force] [--no-restart]
                               pull the Genba checkout, rebuild and replace this binary,
                               restart an idle daemon (--force: also a busy one)
  operator <verb>              used by agents inside a station`;

type ParseConfig = NonNullable<Parameters<typeof parseArgs>[0]>;
type OptionSpec = NonNullable<ParseConfig['options']>;

type ParsedFor<TOptions extends OptionSpec> = ReturnType<
  typeof parseArgs<{ options: TOptions; allowPositionals: true }>
>;

type CommandEntry = {
  prefix: readonly string[];
  run: (deps: CliDeps, rest: readonly string[]) => Promise<number> | null;
};

const defineCommand = <const TOptions extends OptionSpec>(
  prefix: readonly string[],
  options: TOptions,
  handler: (
    deps: CliDeps,
    parsed: ParsedFor<TOptions>,
  ) => Promise<number> | null,
): CommandEntry => ({
  prefix,
  run: (deps, rest) => {
    const parsed = parseArgs({
      args: [...rest],
      allowPositionals: true,
      options,
    }) as ParsedFor<TOptions>;
    return handler(deps, parsed);
  },
});

const COMMANDS: readonly CommandEntry[] = [
  defineCommand(
    ['init'],
    { force: { type: 'boolean', default: false } },
    (deps, { values, positionals }) =>
      positionals.length === 0
        ? runInit(deps, { force: Boolean(values.force) })
        : null,
  ),
  defineCommand(
    ['config', 'migrate'],
    {
      'dry-run': { type: 'boolean', default: false },
      json: { type: 'boolean', default: false },
    },
    (deps, { values, positionals }) =>
      positionals.length === 0
        ? runConfigMigrate(deps, {
            dryRun: Boolean(values['dry-run']),
            json: Boolean(values.json),
          })
        : null,
  ),
  defineCommand(
    ['doctor'],
    { json: { type: 'boolean', default: false } },
    (deps, { values, positionals }) =>
      positionals.length === 0
        ? runDoctor(deps, { json: Boolean(values.json) })
        : null,
  ),
  defineCommand(
    ['templates', 'sync'],
    {
      line: { type: 'string' },
      prefix: { type: 'string' },
      dir: { type: 'string' },
      prune: { type: 'boolean', default: false },
      'dry-run': { type: 'boolean', default: false },
      json: { type: 'boolean', default: false },
    },
    (deps, { values, positionals }) =>
      positionals.length === 0
        ? runTemplatesSync(deps, {
            line: values.line as string | undefined,
            prefix: values.prefix as string | undefined,
            dir: values.dir as string | undefined,
            prune: Boolean(values.prune),
            dryRun: Boolean(values['dry-run']),
            json: Boolean(values.json),
          })
        : null,
  ),
  defineCommand(
    ['templates', 'ls'],
    {
      line: { type: 'string' },
      prefix: { type: 'string' },
      dir: { type: 'string' },
      json: { type: 'boolean', default: false },
    },
    (deps, { values, positionals }) =>
      positionals.length === 0
        ? runTemplatesList(deps, {
            line: values.line as string | undefined,
            prefix: values.prefix as string | undefined,
            dir: values.dir as string | undefined,
            json: Boolean(values.json),
          })
        : null,
  ),
  defineCommand(
    ['test', 'pr'],
    { json: { type: 'boolean', default: false } },
    (deps, { values, positionals }) =>
      positionals.length === 0
        ? runTestPr(deps, { json: Boolean(values.json) })
        : null,
  ),
  defineCommand(['start'], {}, (deps, { positionals }) =>
    positionals.length <= 1 ? runStart(deps, positionals[0]) : null,
  ),
  defineCommand(['scale'], {}, (deps, { positionals }) => {
    const [count] = positionals;
    return positionals.length === 1 && count !== undefined
      ? runScale(deps, count)
      : null;
  }),
  defineCommand(['stop'], {}, (deps, { positionals }) =>
    positionals.length === 0 ? runStop(deps) : null,
  ),
  defineCommand(['orders', 'import'], {}, (deps, { positionals }) =>
    runImport(deps, positionals),
  ),
  defineCommand(
    ['run'],
    {
      once: { type: 'boolean', default: false },
      'no-deliver': { type: 'boolean', default: false },
      slug: { type: 'string' },
      line: { type: 'string' },
      base: { type: 'string' },
    },
    (deps, { values, positionals }) => {
      const [file] = positionals;
      if (positionals.length !== 1 || file === undefined) return null;
      if (values.once) {
        return runOnce(deps, file, {
          noDeliver: Boolean(values['no-deliver']),
          slug: values.slug as string | undefined,
          line: values.line as string | undefined,
          base: values.base as string | undefined,
        });
      }
      if (
        values['no-deliver'] ||
        values.slug !== undefined ||
        values.line !== undefined ||
        values.base !== undefined
      ) {
        throw new CliError(
          '--no-deliver, --slug, --line and --base need --once',
        );
      }
      return runRun(deps, file);
    },
  ),
  defineCommand(
    ['queue'],
    { json: { type: 'boolean', default: false } },
    (deps, { values, positionals }) =>
      positionals.length === 0
        ? runQueue(deps, { json: Boolean(values.json) })
        : null,
  ),
  defineCommand(
    ['sync'],
    { json: { type: 'boolean', default: false } },
    (deps, { values, positionals }) =>
      positionals.length === 0
        ? runSync(deps, { json: Boolean(values.json) })
        : null,
  ),
  defineCommand(
    ['rebase'],
    {
      line: { type: 'string' },
      'dry-run': { type: 'boolean', default: false },
      json: { type: 'boolean', default: false },
    },
    (deps, { values, positionals }) =>
      positionals.length <= 1
        ? runRebase(deps, positionals[0], {
            line: values.line as string | undefined,
            dryRun: Boolean(values['dry-run']),
            json: Boolean(values.json),
          })
        : null,
  ),
  defineCommand(
    ['checks'],
    { json: { type: 'boolean', default: false } },
    (deps, { values, positionals }) =>
      positionals.length === 0
        ? runChecks(deps, { json: Boolean(values.json) })
        : null,
  ),
  defineCommand(
    ['stats'],
    {
      json: { type: 'boolean', default: false },
      line: { type: 'string' },
      since: { type: 'string' },
    },
    (deps, { values, positionals }) =>
      positionals.length === 0
        ? runStats(deps, {
            json: Boolean(values.json),
            line: values.line as string | undefined,
            since: values.since as string | undefined,
          })
        : null,
  ),
  defineCommand(['order', 'cancel'], {}, (deps, { positionals }) => {
    const [slug] = positionals;
    return positionals.length === 1 && slug !== undefined
      ? runCancel(deps, slug)
      : null;
  }),
  defineCommand(
    ['order'],
    { json: { type: 'boolean', default: false } },
    (deps, { values, positionals }) => {
      const [slug] = positionals;
      return positionals.length === 1 && slug !== undefined
        ? runOrder(deps, slug, { json: Boolean(values.json) })
        : null;
    },
  ),
  defineCommand(
    ['incident', 'resolve'],
    {
      step: { type: 'string' },
      diagnosis: { type: 'string' },
    },
    (deps, { values, positionals }) => {
      const [id, resolution] = positionals;
      return positionals.length === 2 &&
        id !== undefined &&
        resolution !== undefined
        ? runIncidentResolve(deps, id, resolution, {
            step: values.step as string | undefined,
            diagnosis: values.diagnosis as string | undefined,
          })
        : null;
    },
  ),
  defineCommand(
    ['incident', 'list'],
    {
      all: { type: 'boolean', default: false },
      json: { type: 'boolean', default: false },
    },
    (deps, { values, positionals }) =>
      positionals.length === 0
        ? runIncidentList(deps, {
            all: Boolean(values.all),
            json: Boolean(values.json),
          })
        : null,
  ),
  defineCommand(
    ['incident'],
    {
      all: { type: 'boolean', default: false },
      json: { type: 'boolean', default: false },
    },
    (deps, { values, positionals }) =>
      positionals.length === 0
        ? runIncidentList(deps, {
            all: Boolean(values.all),
            json: Boolean(values.json),
          })
        : null,
  ),
  defineCommand(
    ['clean'],
    {
      'dry-run': { type: 'boolean', default: false },
      json: { type: 'boolean', default: false },
    },
    (deps, { values, positionals }) =>
      positionals.length === 0
        ? runClean(deps, {
            dryRun: Boolean(values['dry-run']),
            json: Boolean(values.json),
          })
        : null,
  ),
  defineCommand(
    ['watch'],
    {
      json: { type: 'boolean', default: false },
      full: { type: 'boolean', default: false },
      clear: { type: 'boolean', default: false },
      cell: { type: 'string' },
      order: { type: 'string' },
    },
    (deps, { values, positionals }) => {
      if (positionals.length !== 0) return null;
      if (values.full) {
        return values.json
          ? null
          : runWatchFull(
              deps,
              {
                cell: values.cell as string | undefined,
                order: values.order as string | undefined,
              },
              { clear: Boolean(values.clear) },
            );
      }
      return values.cell === undefined &&
        values.order === undefined &&
        !values.clear
        ? runWatch(deps, { json: Boolean(values.json) })
        : null;
    },
  ),
  defineCommand(
    ['update'],
    {
      repo: { type: 'string' },
      force: { type: 'boolean', default: false },
      'no-restart': { type: 'boolean', default: false },
    },
    (deps, { values, positionals }) =>
      positionals.length === 0
        ? runUpdate(deps, {
            repo:
              (values.repo as string | undefined) ||
              process.env[REPO_ENV] ||
              undefined,
            force: Boolean(values.force),
            noRestart: Boolean(values['no-restart']),
          })
        : null,
  ),
];

const depsOf = (): CliDeps => {
  const processes = createProcessAdapter();
  const git = createGitAdapter(processes);
  return {
    cwd: process.cwd(),
    port: portOf(process.env[PORT_ENV]),
    selfCommand: selfCommand(),
    version: typeof GENBA_VERSION === 'string' ? GENBA_VERSION || null : null,
    buildCommit:
      typeof GENBA_BUILD_COMMIT === 'string'
        ? GENBA_BUILD_COMMIT || null
        : null,
    sourceDir:
      typeof GENBA_SOURCE_DIR === 'string' ? GENBA_SOURCE_DIR || null : null,
    binaryPath: process.execPath,
    fs: createNodeFs(),
    readTextIfPresent: (path) =>
      existsSync(path) ? readFileSync(path, 'utf8') : undefined,
    git,
    process: processes,
    catalog: createRunnerCatalog(),
    forgeOf: (manifest) =>
      createForgeRouter({
        process: processes,
        git,
        config: { provider: manifest.git.provider, host: manifest.git.host },
      }),
    out: (text) => console.log(text),
    err: (text) => console.error(text),
    realpath: realpathSync,
    isTTY: Boolean(process.stdout.isTTY),
    onSignal: (signal, handler) => {
      process.on(signal, handler);
      return () => process.off(signal, handler);
    },
  };
};

const wantsHelp = (argv: readonly string[]): boolean => {
  for (const arg of argv) {
    if (arg === '--') return false;
    if (arg === '--help' || arg === '-h') return true;
  }
  return false;
};

const wantsVersion = (argv: readonly string[]): boolean => {
  for (const arg of argv) {
    if (arg === '--') return false;
    if (arg === '--version' || arg === '-v') return true;
  }
  return false;
};

const versionTextOf = (deps: CliDeps): string => {
  const version = deps.version ?? 'dev';
  const commit = deps.buildCommit?.slice(0, SHORT_SHA);
  return commit ? `${version} (${commit})` : version;
};

const matchCommand = (
  argv: readonly string[],
): { entry: CommandEntry; rest: readonly string[] } | null => {
  for (const entry of COMMANDS) {
    if (entry.prefix.every((part, index) => argv[index] === part)) {
      return { entry, rest: argv.slice(entry.prefix.length) };
    }
  }
  return null;
};

export const runCli = async (
  argv: readonly string[],
  deps: CliDeps = depsOf(),
): Promise<number> => {
  if (wantsHelp(argv)) {
    deps.out(USAGE);
    return EXIT.ok;
  }
  if (wantsVersion(argv)) {
    deps.out(versionTextOf(deps));
    return EXIT.ok;
  }
  const matched = matchCommand(argv);
  if (matched === null) {
    deps.err(USAGE);
    return EXIT.argument;
  }
  try {
    const result = matched.entry.run(deps, matched.rest);
    if (result === null) {
      deps.err(USAGE);
      return EXIT.argument;
    }
    return await result;
  } catch (error) {
    if (
      error instanceof TypeError &&
      'code' in error &&
      error.code === 'ERR_PARSE_ARGS_UNKNOWN_OPTION'
    ) {
      deps.err(`${error.message}\n${USAGE}`);
      return EXIT.argument;
    }
    if (
      error instanceof TypeError &&
      'code' in error &&
      error.code === 'ERR_PARSE_ARGS_INVALID_OPTION_VALUE'
    ) {
      deps.err(`${error.message}\n${USAGE}`);
      return EXIT.argument;
    }
    if (error instanceof ApiUnreachableError) {
      deps.err(error.message);
      return EXIT.unreachable;
    }
    if (error instanceof CliError || error instanceof ApiError) {
      deps.err(error.message);
      return EXIT.refused;
    }
    deps.err(error instanceof Error ? error.message : String(error));
    return EXIT.refused;
  }
};
