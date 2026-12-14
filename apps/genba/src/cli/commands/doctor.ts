import { join, relative } from 'node:path';
import { BUILTIN_ROLES } from '@repo/cell/builtin/registry';
import { guidanceKeyOf, resolveGuidance } from '@repo/cell/domain/guidance';
import type { GuidanceEntry } from '@repo/cell/domain/guidance';
import { templateProblemsOf } from '@repo/cell/domain/pr-template';
import { agentsOf, checksOfLine, parseLine } from '@repo/line/line';
import type { AgentDefinition, LineDefinition } from '@repo/line/line';
import { guidanceOf, parseRole } from '@repo/cell/domain/role';
import { RUNS_DIR, dreamMarkPathOf, runSummaryPathOf } from '@repo/line/cells';
import {
  LINES_DIR,
  PR_TEMPLATE_PATH,
  rolePathOf,
  toPosixPath,
} from '@repo/line/runtime-paths';
import type { RepoManifest } from '@repo/line/manifest';
import {
  DREAM_LINE,
  parseMemoryPage,
  parseRunSummary,
} from '@repo/line/memory';
import { memoryProblemsOf } from '@repo/cell/domain/memory';
import type { CliDeps } from '../context.ts';
import { manifestOf, repoRootOf } from '../context.ts';
import { findDaemon } from '../daemon-link.ts';

const SHORT_SHA = 7;
const GENBA_ENTRY = 'apps/genba/src/bin.ts';
// What the binary is compiled from. Commits elsewhere do not make it stale.
const BINARY_SOURCES = [
  'bun.lock',
  ':(glob)apps/genba/src/**',
  ':(glob)packages/*/src/**',
  ':(exclude,glob)packages/nitpick/**',
  ':(exclude,glob)**/__tests__/**',
];
// A verifiedAt starting with "--" would be read by git as an option, e.g. --output=<file>.
const COMMIT_ID = /^[0-9a-f]{4,40}$/i;

type Level = 'ok' | 'warn' | 'fail';

type Check = { level: Level; name: string; detail: string };

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const runnerChecks = async (
  deps: CliDeps,
  agents: readonly AgentDefinition[],
): Promise<Check[]> => {
  const names = [...new Set(agents.map((agent) => agent.runner))];
  return Promise.all(
    names.map(async (name): Promise<Check> => {
      const check = (level: Level, detail: string): Check => ({
        level,
        name: `runner ${name}`,
        detail,
      });
      if (!(await deps.catalog.isInstalled(name))) {
        return check('fail', 'not installed');
      }
      const reads = agents.some(
        (agent) => agent.runner === name && agent.permission === 'read',
      );
      if (reads && !deps.catalog.restrictsReadMode(name)) {
        return check('fail', 'cannot run read-only roles (no read mode)');
      }
      return name === 'claude'
        ? check('ok', 'installed; read mode denies edit tools, shell can write')
        : check(
            'warn',
            'installed; read mode and operator access are unverified',
          );
    }),
  );
};

// Line files, the roles they name, and what their agents and gates need.
const lineChecks = async (
  deps: CliDeps,
  root: string,
  manifest: RepoManifest,
): Promise<Check[]> => {
  const check = (level: Level, detail: string): Check => ({
    level,
    name: 'lines and roles',
    detail,
  });
  const read = (path: string): Promise<string> =>
    deps.fs.readText(join(root, path));
  const files = (await deps.fs.list(join(root, LINES_DIR))).filter((file) =>
    file.endsWith('.yml'),
  );
  if (files.length === 0) {
    return [check('fail', `no line files in ${LINES_DIR}`)];
  }
  const problems: string[] = [];
  const guidance = new Map<string, GuidanceEntry>();
  const lines: LineDefinition[] = [];
  for (const file of files) {
    try {
      lines.push(
        parseLine(await read(`${LINES_DIR}/${file}`), manifest.operators),
      );
    } catch (error) {
      problems.push(`${file}: ${messageOf(error)}`);
    }
  }
  const lineNames = new Set(files.map((file) => file.slice(0, -4)));
  if (!lineNames.has(manifest.defaults.line)) {
    problems.push(
      `default line "${manifest.defaults.line}" is missing (${LINES_DIR}/${manifest.defaults.line}.yml)`,
    );
  }
  const agents = [
    ...lines.flatMap(agentsOf),
    ...Object.values(manifest.operators),
    manifest.mechanic,
  ];
  const roles = [...new Set(agents.map((agent) => agent.profile))];
  for (const role of roles) {
    try {
      const path = rolePathOf(role);
      const parsed = (await deps.fs.exists(join(root, path)))
        ? parseRole(await read(path), BUILTIN_ROLES)
        : Object.hasOwn(BUILTIN_ROLES, role)
          ? parseRole(BUILTIN_ROLES[role as keyof typeof BUILTIN_ROLES])
          : (() => {
              throw new Error(`missing ${path}`);
            })();
      const { rules, skills } = guidanceOf(parsed, manifest);
      for (const entry of [...rules, ...skills]) {
        guidance.set(guidanceKeyOf(entry), entry);
      }
    } catch (error) {
      problems.push(`role ${role}: ${messageOf(error)}`);
    }
  }
  const { files: present, missing } = await resolveGuidance(deps.fs, root, [
    ...guidance.values(),
  ]);
  const unverified = lines
    .filter(
      (line) => line.name !== DREAM_LINE && checksOfLine(line).length === 0,
    )
    .map((line) => line.name);
  return [
    problems.length === 0
      ? check('ok', `${files.length} lines, ${roles.length} roles`)
      : check('fail', problems.join('; ')),
    ...(lineNames.has(DREAM_LINE)
      ? []
      : [
          {
            level: 'warn' as const,
            name: 'dream line',
            detail: `missing ${LINES_DIR}/${DREAM_LINE}.yml (needed for genba dream)`,
          },
        ]),
    {
      // A warning: `changeover.worktree` may generate them in each worktree.
      level: missing.length === 0 ? 'ok' : 'warn',
      name: 'rules and skills',
      detail:
        missing.length === 0
          ? `${present.length} files present`
          : `missing here: ${missing.join(', ')}`,
    },
    {
      level: unverified.length === 0 ? 'ok' : 'warn',
      name: 'quality gates',
      detail:
        unverified.length === 0
          ? 'every line runs checks'
          : `no checks in: ${unverified.join(', ')}`,
    },
    ...(await runnerChecks(deps, agents)),
  ];
};

const memoryCheck = async (
  deps: CliDeps,
  root: string,
  manifest: RepoManifest,
): Promise<Check> => {
  const files = (await deps.fs.filesAt(join(root, manifest.memory))).filter(
    (file) => file.endsWith('.md'),
  );
  if (files.length === 0) {
    return { level: 'ok', name: 'memory', detail: 'no memory pages' };
  }
  const invalid = await memoryProblemsOf(deps.fs, root, manifest.memory);
  const stale: string[] = [];
  for (const file of files) {
    const path = toPosixPath(relative(root, file));
    const { paths, verifiedAt } = parseMemoryPage(
      path,
      await deps.fs.readText(file),
    );
    if (!verifiedAt || !COMMIT_ID.test(verifiedAt) || paths.length === 0) {
      continue;
    }
    const diff = await deps.process.run(
      'git',
      ['diff', '--stat', `${verifiedAt}..HEAD`, '--', ...paths],
      root,
    );
    if (diff.exitCode === 0 && diff.stdout.trim().length > 0) {
      stale.push(path);
    }
  }
  const problems = [
    ...invalid,
    ...(stale.length > 0
      ? [`paths changed since verifiedAt: ${stale.join(', ')}`]
      : []),
  ];
  return {
    level: invalid.length > 0 ? 'fail' : stale.length > 0 ? 'warn' : 'ok',
    name: 'memory',
    detail: [`${files.length} pages`, ...problems].join('; '),
  };
};

// Counts local run summaries only: the forge is never asked, so doctor stays offline.
const dreamRunsCheck = async (
  deps: CliDeps,
  root: string,
  manifest: RepoManifest,
): Promise<Check> => {
  const orderIds = await deps.fs.list(join(root, RUNS_DIR));
  let pending = 0;
  for (const orderId of orderIds) {
    const path = join(root, runSummaryPathOf(orderId));
    if (!(await deps.fs.exists(path))) continue;
    if (await deps.fs.exists(join(root, dreamMarkPathOf(orderId)))) continue;
    const summary = parseRunSummary(await deps.fs.readText(path));
    if (summary?.line !== DREAM_LINE) pending += 1;
  }
  const threshold = manifest.dream.everyMerged;
  const summary = `${pending}/${threshold} run summaries pending`;
  return pending >= threshold
    ? {
        level: 'warn',
        name: 'dream runs',
        detail: `${summary}: run \`genba dream\``,
      }
    : { level: 'ok', name: 'dream runs', detail: summary };
};

const herdrCheck = async (deps: CliDeps, root: string): Promise<Check> => {
  const status = await deps.process.run('herdr', ['status', 'server'], root);
  const running =
    status.exitCode === 0 && /^status: running$/m.test(status.stdout);
  return {
    level: running ? 'ok' : 'fail',
    name: 'herdr',
    detail: running
      ? 'server running'
      : 'config sets herdr: true, but no herdr server is running',
  };
};

// A missing template is the built-in default, so only a file genba would read can fail.
const templateCheck = async (deps: CliDeps, root: string): Promise<Check> => {
  const path = join(root, PR_TEMPLATE_PATH);
  if (!(await deps.fs.exists(path))) {
    return { level: 'ok', name: 'pr template', detail: 'built-in default' };
  }
  const problems = templateProblemsOf(await deps.fs.readText(path));
  return problems.length === 0
    ? { level: 'ok', name: 'pr template', detail: 'valid' }
    : { level: 'fail', name: 'pr template', detail: problems.join('; ') };
};

// Only genba's own repo can tell whether the binary lags behind it.
const buildChecks = async (deps: CliDeps, root: string): Promise<Check[]> => {
  const { buildCommit } = deps;
  if (
    buildCommit === null ||
    !(await deps.fs.exists(join(root, GENBA_ENTRY)))
  ) {
    return [];
  }
  const { exitCode } = await deps.process.run(
    'git',
    ['diff', '--quiet', buildCommit, 'HEAD', '--', ...BINARY_SOURCES],
    root,
  );
  const built = `built from ${buildCommit.slice(0, SHORT_SHA)}`;
  const rebuild =
    'run `bun run build` and `node scripts/install.mjs`, then restart the daemon';
  return [
    {
      level: exitCode === 0 ? 'ok' : 'warn',
      name: 'binary',
      detail:
        exitCode === 0
          ? `${built}, matches the checkout`
          : exitCode === 1
            ? `${built}, sources differ from HEAD: ${rebuild}`
            : `${built}, unknown in this checkout: ${rebuild}`,
    },
  ];
};

const checksOf = async (deps: CliDeps, root: string): Promise<Check[]> => {
  let manifest: RepoManifest;
  try {
    manifest = await manifestOf(deps, root);
  } catch (error) {
    return [
      {
        level: 'fail',
        name: 'config',
        detail: error instanceof Error ? error.message : String(error),
      },
    ];
  }
  const origin = await deps.git.remoteUrl(root);
  const hasIdentity = await deps.git.hasAuthorIdentity(root);
  const authenticated =
    origin !== null &&
    (await deps
      .forgeOf(manifest)
      .checkAuth(root)
      .catch(() => false));
  return [
    { level: 'ok', name: 'config', detail: manifest.project },
    {
      level: hasIdentity ? 'ok' : 'fail',
      name: 'git identity',
      detail: hasIdentity
        ? 'configured'
        : 'missing user.name or user.email (run git config --global user.name and user.email)',
    },
    {
      level: origin === null ? 'fail' : 'ok',
      name: 'origin remote',
      detail: origin === null ? 'missing' : 'present',
    },
    {
      level: authenticated ? 'ok' : 'fail',
      name: `${manifest.git.provider} login`,
      detail: authenticated ? 'authenticated' : 'not authenticated',
    },
    ...(await lineChecks(deps, root, manifest)),
    await memoryCheck(deps, root, manifest),
    await dreamRunsCheck(deps, root, manifest),
    ...(manifest.herdr ? [await herdrCheck(deps, root)] : []),
  ];
};

export const runDoctor = async (
  deps: CliDeps,
  { json }: { json: boolean },
): Promise<number> => {
  const root = await repoRootOf(deps);
  const checks = [
    ...(await checksOf(deps, root)),
    await templateCheck(deps, root),
    ...(await buildChecks(deps, root)),
  ];
  const link = await findDaemon(deps);
  checks.push({
    level: link?.health.crashLoop ? 'fail' : 'ok',
    name: 'daemon',
    detail:
      link === null
        ? 'not running'
        : `running with ${link.health.cells.length}/${link.health.desired} cells${link.health.crashLoop ? ' (crash loop)' : ''}`,
  });
  deps.out(
    json
      ? JSON.stringify(checks, null, 2)
      : checks
          .map(
            (check) =>
              `${check.level.padEnd(4)} ${check.name}: ${check.detail}`,
          )
          .join('\n'),
  );
  return checks.some((check) => check.level === 'fail') ? 1 : 0;
};
