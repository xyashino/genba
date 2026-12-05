import { existsSync, readFileSync } from 'node:fs';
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
import { DREAM_LINE_TEMPLATE } from '../builtin/registry.ts';
import { runClean } from './commands/clean.ts';
import { runDoctor } from './commands/doctor.ts';
import { runChecks } from './commands/checks.ts';
import { runDream } from './commands/dream.ts';
import { runIncidentList, runIncidentResolve } from './commands/incidents.ts';
import { runInit } from './commands/init.ts';
import {
  runCancel,
  runImport,
  runOrder,
  runQueue,
  runRun,
} from './commands/orders.ts';
import { runScale, runStart, runStop, runWatch } from './commands/daemon.ts';
import { runSync } from './commands/sync.ts';
import { runTestPr } from './commands/test.ts';
import { REPO_ENV, runUpdate } from './commands/update.ts';
import { runWatchFull } from './commands/watch-full.ts';
import { runOnce, runOrderOnce } from '../standalone/main.ts';
import type { CliDeps } from './context.ts';
import { CliError } from './context.ts';

const USAGE = `usage: genba <command>
  init [--force]               detect the repo and write .genba/config.json
  doctor [--json]              check config, runners, forge login, daemon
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
  checks [--json]              CI result of each delivered PR
  order <slug> [--json]        show one order
  order cancel <slug>          cancel an order
  incident [--all] [--json]    list open incidents
  incident resolve <id> <resolution> [--step <station>] [--diagnosis <text>]
                               resolution: ${INCIDENT_RESOLUTIONS.join('|')}
  watch [--json]               stream daemon events
  watch --full [--cell <name>] [--order <slug>]
                               Cell history in detail, then live
  dream [--now] [--dry-run] [--json]
                               consolidate merged runs into .genba/memory/ and clean closed runs
  clean [--dry-run] [--json]   remove closed runs and worktrees and branches of
                               closed or merged orders
  update [--repo <path>] [--force] [--no-restart]
                               pull the Genba checkout, rebuild and replace this binary,
                               restart an idle daemon (--force: also a busy one)
  operator <verb>              used by agents inside a station`;

const parse = (argv: readonly string[]) =>
  parseArgs({
    args: [...argv],
    allowPositionals: true,
    options: {
      force: { type: 'boolean', default: false },
      json: { type: 'boolean', default: false },
      full: { type: 'boolean', default: false },
      once: { type: 'boolean', default: false },
      'no-deliver': { type: 'boolean', default: false },
      slug: { type: 'string' },
      line: { type: 'string' },
      base: { type: 'string' },
      now: { type: 'boolean', default: false },
      'dry-run': { type: 'boolean', default: false },
      cell: { type: 'string' },
      order: { type: 'string' },
      all: { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
      step: { type: 'string' },
      diagnosis: { type: 'string' },
      repo: { type: 'string' },
      'no-restart': { type: 'boolean', default: false },
    },
  });

const depsOf = (): CliDeps => {
  const processes = createProcessAdapter();
  const git = createGitAdapter(processes);
  return {
    cwd: process.cwd(),
    port: portOf(process.env[PORT_ENV]),
    selfCommand: selfCommand(),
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
  };
};

const route = (
  deps: CliDeps,
  { values, positionals }: ReturnType<typeof parse>,
): Promise<number> | null => {
  const [command, first, second, third] = positionals;
  const { json } = values;
  switch (command) {
    case 'init':
      return runInit(deps, { force: values.force });
    case 'doctor':
      return runDoctor(deps, { json });
    case 'test':
      return first === 'pr' ? runTestPr(deps, { json }) : null;
    case 'start':
      return runStart(deps, first);
    case 'scale':
      return first === undefined ? null : runScale(deps, first);
    case 'stop':
      return runStop(deps);
    case 'orders':
      return first === 'import' ? runImport(deps, positionals.slice(2)) : null;
    case 'run':
      if (first === undefined) return null;
      if (values.once) {
        return runOnce(deps, first, {
          noDeliver: values['no-deliver'],
          slug: values.slug,
          line: values.line,
          base: values.base,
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
      return runRun(deps, first);
    case 'queue':
      return runQueue(deps, { json });
    case 'sync':
      return runSync(deps, { json });
    case 'checks':
      return runChecks(deps, { json });
    case 'order':
      if (first === 'cancel') {
        return second === undefined ? null : runCancel(deps, second);
      }
      return first === undefined ? null : runOrder(deps, first, { json });
    case 'incident':
      if (first === 'resolve') {
        return second === undefined || third === undefined
          ? null
          : runIncidentResolve(deps, second, third, {
              step: values.step,
              diagnosis: values.diagnosis,
            });
      }
      return first === undefined || first === 'list'
        ? runIncidentList(deps, { all: values.all, json })
        : null;
    case 'clean':
      return runClean(deps, { dryRun: values['dry-run'], json });
    case 'watch': {
      const { full, cell, order } = values;
      if (full) return json ? null : runWatchFull(deps, { cell, order });
      return cell === undefined && order === undefined
        ? runWatch(deps, { json })
        : null;
    }
    case 'update':
      return runUpdate(deps, {
        repo: values.repo || process.env[REPO_ENV] || undefined,
        force: values.force,
        noRestart: values['no-restart'],
      });
    case 'dream':
      return runDream(
        deps,
        { now: values.now, dryRun: values['dry-run'], json },
        (cliDeps, order) =>
          runOrderOnce(cliDeps, order, {
            fallbackLine: { name: 'dream', text: DREAM_LINE_TEMPLATE },
          }),
      );
    default:
      return null;
  }
};

export const runCli = async (
  argv: readonly string[],
  deps: CliDeps = depsOf(),
): Promise<number> => {
  let parsed: ReturnType<typeof parse>;
  try {
    parsed = parse(argv);
  } catch (error) {
    console.error(
      `${error instanceof Error ? error.message : error}\n${USAGE}`,
    );
    return EXIT.argument;
  }
  if (parsed.values.help) {
    console.log(USAGE);
    return EXIT.ok;
  }
  try {
    const result = route(deps, parsed);
    if (result === null) {
      console.error(USAGE);
      return EXIT.argument;
    }
    return await result;
  } catch (error) {
    if (error instanceof ApiUnreachableError) {
      console.error(error.message);
      return EXIT.unreachable;
    }
    if (error instanceof CliError || error instanceof ApiError) {
      console.error(error.message);
      return EXIT.refused;
    }
    console.error(error instanceof Error ? error.message : String(error));
    return EXIT.refused;
  }
};
