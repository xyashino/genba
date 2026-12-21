import { join, relative } from 'node:path';
import { BUILTIN_ROLES } from '@repo/cell/builtin/registry';
import { guidanceKeyOf, resolveGuidance } from '@repo/cell/domain/guidance';
import type { GuidanceEntry } from '@repo/cell/domain/guidance';
import { parseHerdrTemplateMeta } from '@repo/cell/domain/herdr-template';
import { memoryProblemsOf } from '@repo/cell/domain/memory';
import { templateProblemsOf } from '@repo/cell/domain/pr-template';
import { guidanceOf, parseRole } from '@repo/cell/domain/role';
import { agentsOf, checksOfLine, parseLine } from '@repo/line/line';
import type { AgentDefinition, LineDefinition } from '@repo/line/line';
import type { RepoManifest } from '@repo/line/manifest';
import { parseMemoryPage } from '@repo/line/memory';
import {
  LINES_DIR,
  PR_TEMPLATE_PATH,
  rolePathOf,
  toPosixPath,
} from '@repo/line/runtime-paths';
import type { CliDeps } from '../context.ts';
import {
  herdrTemplatesDirOf,
  inspectTemplates,
} from '../commands/templates.ts';
import { mapLimit } from './concurrency.ts';

const SHORT_SHA = 7;
const GENBA_ENTRY = 'apps/genba/src/bin.ts';
const GIT_DIFF_CONCURRENCY = 4;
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

export type CheckLevel = 'ok' | 'warn' | 'fail';

export type DoctorCheck = { level: CheckLevel; name: string; detail: string };

const sanitizeProject = (value: string): string =>
  value
    .toLowerCase()
    .replaceAll(/[^a-z0-9-]+/g, '-')
    .replaceAll(/-+/g, '-')
    .replaceAll(/^-+|-+$/g, '') || 'project';

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

export const runnerChecks = async (
  deps: CliDeps,
  agents: readonly AgentDefinition[],
): Promise<DoctorCheck[]> => {
  const names = [...new Set(agents.map((agent) => agent.runner))];
  return Promise.all(
    names.map(async (name): Promise<DoctorCheck> => {
      const check = (level: CheckLevel, detail: string): DoctorCheck => ({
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

export const lineChecks = async (
  deps: CliDeps,
  root: string,
  manifest: RepoManifest,
): Promise<DoctorCheck[]> => {
  const check = (level: CheckLevel, detail: string): DoctorCheck => ({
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
    .filter((line) => checksOfLine(line).length === 0)
    .map((line) => line.name);
  return [
    problems.length === 0
      ? check('ok', `${files.length} lines, ${roles.length} roles`)
      : check('fail', problems.join('; ')),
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

export const memoryCheck = async (
  deps: CliDeps,
  root: string,
  manifest: RepoManifest,
): Promise<DoctorCheck> => {
  if (!manifest.memory.enabled) {
    return { level: 'ok', name: 'memory', detail: 'disabled' };
  }
  const memoryDir = manifest.memory.dir;
  const files = (await deps.fs.filesAt(join(root, memoryDir))).filter((file) =>
    file.endsWith('.md'),
  );
  if (files.length === 0) {
    return { level: 'ok', name: 'memory', detail: 'no memory pages' };
  }
  const invalid = await memoryProblemsOf(deps.fs, root, memoryDir);
  const stalePaths = await mapLimit(
    files,
    GIT_DIFF_CONCURRENCY,
    async (file): Promise<string | null> => {
      const path = toPosixPath(relative(root, file));
      const { paths, verifiedAt } = parseMemoryPage(
        path,
        await deps.fs.readText(file),
      );
      if (!verifiedAt || !COMMIT_ID.test(verifiedAt) || paths.length === 0) {
        return null;
      }
      const diff = await deps.process.run(
        'git',
        ['diff', '--stat', `${verifiedAt}..HEAD`, '--', ...paths],
        root,
      );
      return diff.exitCode === 0 && diff.stdout.trim().length > 0 ? path : null;
    },
  );
  const stale = stalePaths.filter((path): path is string => path !== null);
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

export const herdrCheck = async (
  deps: CliDeps,
  root: string,
): Promise<DoctorCheck> => {
  const status = await deps.process.run(
    'hc',
    ['server', 'status', '--json'],
    root,
  );
  let running = false;
  let lingerOff = false;
  let lingerUser: string | null = null;
  if (status.exitCode === 0) {
    try {
      const parsed = JSON.parse(status.stdout) as {
        core?: { id?: unknown };
        pid?: unknown;
        keeps_running_after_logout?: unknown;
        logout_linger_user?: unknown;
      };
      running =
        typeof parsed.core?.id === 'string' &&
        parsed.core.id.length > 0 &&
        typeof parsed.pid === 'number';
      lingerOff = parsed.keeps_running_after_logout === false;
      lingerUser =
        typeof parsed.logout_linger_user === 'string' &&
        parsed.logout_linger_user.length > 0
          ? parsed.logout_linger_user
          : null;
    } catch {
      running = false;
    }
  }
  if (!running) {
    return {
      level: 'fail',
      name: 'herdr',
      detail: 'herdr-core server is not running (run `hc server start`)',
    };
  }
  if (lingerOff) {
    const user = lingerUser ?? '<user>';
    return {
      level: 'warn',
      name: 'herdr',
      detail: `server running, but stops on logout (run \`sudo loginctl enable-linger -- ${user}\`)`,
    };
  }
  return {
    level: 'ok',
    name: 'herdr',
    detail: 'server running',
  };
};

export const templateCheck = async (
  deps: CliDeps,
  root: string,
): Promise<DoctorCheck> => {
  const path = join(root, PR_TEMPLATE_PATH);
  if (!(await deps.fs.exists(path))) {
    return { level: 'ok', name: 'pr template', detail: 'built-in default' };
  }
  const problems = templateProblemsOf(await deps.fs.readText(path));
  return problems.length === 0
    ? { level: 'ok', name: 'pr template', detail: 'valid' }
    : { level: 'fail', name: 'pr template', detail: problems.join('; ') };
};

export const herdrTemplatesCheck = async (
  deps: CliDeps,
  root: string,
  manifest: RepoManifest,
  dir?: string,
): Promise<DoctorCheck> => {
  const targetDir = herdrTemplatesDirOf({ dir });
  const check = (level: CheckLevel, detail: string): DoctorCheck => ({
    level,
    name: 'herdr templates',
    detail,
  });
  if (!(await deps.fs.exists(targetDir))) {
    return check('ok', 'none synced');
  }
  const files = (await deps.fs.list(targetDir)).filter((file) =>
    file.endsWith('.md'),
  );
  const project = sanitizeProject(manifest.project);
  let hasManaged = false;
  for (const file of files) {
    const meta = parseHerdrTemplateMeta(
      await deps.fs.readText(join(targetDir, file)),
    );
    if (
      meta?.generatedBy === 'genba' &&
      meta.project === project &&
      meta.line === undefined
    ) {
      hasManaged = true;
      break;
    }
  }
  if (!hasManaged) {
    return check('ok', 'none synced');
  }
  const inspected = await inspectTemplates(deps, root, manifest, {
    dir: targetDir,
  });
  const stale = inspected.templates
    .filter((entry) => entry.status === 'stale')
    .map((entry) => entry.fileName);
  const orphaned = inspected.templates
    .filter((entry) => entry.status === 'orphaned')
    .map((entry) => entry.fileName);
  if (stale.length === 0 && orphaned.length === 0) {
    return check('ok', 'up to date');
  }
  const parts: string[] = [];
  if (stale.length > 0) parts.push(`stale: ${stale.join(', ')}`);
  if (orphaned.length > 0) parts.push(`orphaned: ${orphaned.join(', ')}`);
  return check('warn', `${parts.join('; ')} (run \`genba templates sync\`)`);
};

export const buildChecks = async (
  deps: CliDeps,
  root: string,
): Promise<DoctorCheck[]> => {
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
