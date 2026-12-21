import { homedir } from 'node:os';
import { join, posix, win32 } from 'node:path';
import { BUILTIN_ROLES } from '@repo/cell/builtin/registry';
import { resolveGuidance } from '@repo/cell/domain/guidance';
import {
  compileHerdrTemplate,
  parseHerdrTemplateMeta,
} from '@repo/cell/domain/herdr-template';
import type {
  HerdrTemplateGuidance,
  HerdrTemplateMeta,
  HerdrTemplateOutput,
} from '@repo/cell/domain/herdr-template';
import { guidanceOf, parseRole } from '@repo/cell/domain/role';
import type { RoleDefinition } from '@repo/cell/domain/role';
import { checksOfLine, parseLine } from '@repo/line/line';
import type { AgentDefinition } from '@repo/line/line';
import type { RepoManifest } from '@repo/line/manifest';
import { isAssetName, linePathOf, rolePathOf } from '@repo/line/runtime-paths';
import { EXIT } from '#domain/exit-codes.ts';
import type { CliDeps } from '../context.ts';
import { CliError, manifestOf, repoRootOf } from '../context.ts';

const HERDR_DIR = 'herdr-core';
const TEMPLATES_SUBDIR = 'templates';

export type HerdrTemplatesDirOptions = {
  dir?: string;
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  homeDir?: string;
};

export type TemplatesSyncOptions = {
  dryRun: boolean;
  json: boolean;
  prune: boolean;
  dir?: string;
  prefix?: string;
  line?: string;
};

export type TemplatesListOptions = {
  json: boolean;
  dir?: string;
  prefix?: string;
  line?: string;
};

export type TemplateSyncAction =
  'created' | 'updated' | 'unchanged' | 'skipped' | 'pruned';

export type TemplateSyncEntry = {
  operator: string;
  name?: string;
  fileName?: string;
  path?: string;
  action: TemplateSyncAction;
  reason?: string;
};

export type TemplatesSyncResult = {
  dir: string;
  dryRun: boolean;
  line: string | null;
  templates: TemplateSyncEntry[];
  warnings: string[];
};

export type TemplateListStatus =
  'synced' | 'stale' | 'missing' | 'conflict' | 'orphaned';

export type TemplateListEntry = {
  operator?: string;
  name: string;
  fileName: string;
  path: string;
  status: TemplateListStatus;
  line?: string;
};

export type TemplatesListResult = {
  dir: string;
  line: string | null;
  templates: TemplateListEntry[];
  warnings: string[];
};

type ResolvedScope = {
  operators: Record<string, AgentDefinition>;
  checks?: readonly string[];
};

type CompiledTemplateEntry = {
  operator: string;
  agent: AgentDefinition;
  compiled: HerdrTemplateOutput;
};

const sanitizeSegment = (value: string): string =>
  value
    .toLowerCase()
    .replaceAll(/[^a-z0-9-]+/g, '-')
    .replaceAll(/-+/g, '-')
    .replaceAll(/^-+|-+$/g, '');

const sanitizedProjectOf = (project: string): string =>
  sanitizeSegment(project) || 'project';

const matchesLineScope = (
  meta: HerdrTemplateMeta,
  line: string | undefined,
): boolean =>
  line === undefined ? meta.line === undefined : meta.line === line;

const isManagedForScope = (
  meta: HerdrTemplateMeta | null,
  sanitizedProject: string,
  line: string | undefined,
): boolean =>
  meta !== null &&
  meta.generatedBy === 'genba' &&
  meta.project === sanitizedProject &&
  matchesLineScope(meta, line);

const readIfPresent = async (
  deps: CliDeps,
  filePath: string,
): Promise<string | undefined> => {
  if (!(await deps.fs.exists(filePath))) return undefined;
  return deps.fs.readText(filePath);
};

const listTemplateFiles = async (
  deps: CliDeps,
  targetDir: string,
): Promise<string[]> => {
  if (!(await deps.fs.exists(targetDir))) return [];
  const entries = await deps.fs.list(targetDir);
  return entries.filter((entry) => entry.endsWith('.md')).sort();
};

const resolveScope = async (
  deps: CliDeps,
  root: string,
  manifest: RepoManifest,
  lineName: string | undefined,
): Promise<ResolvedScope> => {
  if (lineName === undefined) {
    const operators: Record<string, AgentDefinition> = {
      ...manifest.operators,
    };
    if (!Object.hasOwn(operators, 'mechanic')) {
      operators['mechanic'] = manifest.mechanic;
    }
    return { operators };
  }
  if (!isAssetName(lineName)) {
    throw new CliError(`invalid line name "${lineName}"`);
  }
  const relPath = linePathOf(lineName);
  const absPath = join(root, relPath);
  if (!(await deps.fs.exists(absPath))) {
    throw new CliError(`line "${lineName}" not found (${relPath})`);
  }
  let parsed;
  try {
    parsed = parseLine(await deps.fs.readText(absPath), manifest.operators);
  } catch (error) {
    throw new CliError(
      `${relPath} is invalid: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const operators: Record<string, AgentDefinition> = { ...parsed.operators };
  if (!Object.hasOwn(operators, 'mechanic')) {
    operators['mechanic'] = parsed.mechanic ?? manifest.mechanic;
  }
  return { operators, checks: checksOfLine(parsed) };
};

const loadRole = async (
  deps: CliDeps,
  root: string,
  profile: string,
): Promise<RoleDefinition> => {
  const relPath = rolePathOf(profile);
  const absPath = join(root, relPath);
  let source: string | undefined;
  if (await deps.fs.exists(absPath)) {
    source = await deps.fs.readText(absPath);
  } else if (Object.hasOwn(BUILTIN_ROLES, profile)) {
    source = BUILTIN_ROLES[profile as keyof typeof BUILTIN_ROLES];
  }
  if (source === undefined) {
    throw new CliError(`role "${profile}" not found (${relPath})`);
  }
  try {
    return parseRole(source, BUILTIN_ROLES);
  } catch (error) {
    throw new CliError(
      `role "${profile}" is invalid: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
};

const compileOperators = async (
  deps: CliDeps,
  root: string,
  manifest: RepoManifest,
  options: { prefix?: string; line?: string },
): Promise<{
  entries: CompiledTemplateEntry[];
  skipped: TemplateSyncEntry[];
  warnings: string[];
}> => {
  const scope = await resolveScope(deps, root, manifest, options.line);
  const operatorKeys = Object.keys(scope.operators).sort((a, b) =>
    a.localeCompare(b),
  );
  const entries: CompiledTemplateEntry[] = [];
  const skipped: TemplateSyncEntry[] = [];
  const warnings: string[] = [];

  for (const operator of operatorKeys) {
    const agent = scope.operators[operator]!;
    const role = await loadRole(deps, root, agent.profile);
    const { rules, skills } = guidanceOf(role, manifest);
    const [resolvedRules, resolvedSkills] = await Promise.all([
      resolveGuidance(deps.fs, root, rules),
      resolveGuidance(deps.fs, root, skills),
    ]);
    const guidance: HerdrTemplateGuidance = {
      rules: resolvedRules.files,
      skills: resolvedSkills.files,
      ...(manifest.memory.enabled ? { memoryDir: manifest.memory.dir } : {}),
    };
    const launch = deps.catalog.interactiveLaunch(agent.runner, {
      model: agent.model,
      permission: agent.permission,
    });
    if (launch === undefined) {
      const reason = `runner "${agent.runner}" does not support interactive templates`;
      warnings.push(`${operator}: ${reason}`);
      skipped.push({ operator, action: 'skipped', reason });
      continue;
    }
    const compiled = compileHerdrTemplate({
      project: manifest.project,
      prefix: options.prefix,
      operator,
      role,
      permission: agent.permission,
      launch,
      guidance,
      checks: scope.checks,
      lineName: options.line,
    });
    for (const warning of compiled.warnings) {
      warnings.push(`${operator}: ${warning}`);
    }
    entries.push({ operator, agent, compiled });
  }

  return { entries, skipped, warnings };
};

const formatSyncSummary = (result: TemplatesSyncResult): string => {
  const lines: string[] = [
    `${result.dryRun ? 'dry-run ' : ''}templates dir: ${result.dir}`,
  ];
  for (const entry of result.templates) {
    const label = entry.fileName ?? entry.operator;
    const detail = entry.reason ? ` (${entry.reason})` : '';
    lines.push(`${entry.action.padEnd(9)} ${label}${detail}`);
  }
  for (const warning of result.warnings) {
    lines.push(`warn      ${warning}`);
  }
  return lines.join('\n');
};

const formatListSummary = (result: TemplatesListResult): string => {
  const lines: string[] = [`templates dir: ${result.dir}`];
  for (const entry of result.templates) {
    lines.push(`${entry.status.padEnd(8)} ${entry.fileName}`);
  }
  for (const warning of result.warnings) {
    lines.push(`warn     ${warning}`);
  }
  return lines.join('\n');
};

export const herdrTemplatesDirOf = (
  options?: HerdrTemplatesDirOptions,
): string => {
  if (options?.dir !== undefined && options.dir.length > 0) {
    return options.dir;
  }
  const env = options?.env ?? process.env;
  const platform = options?.platform ?? process.platform;
  const homeDir = options?.homeDir ?? homedir();
  const pathJoin = platform === 'win32' ? win32.join : posix.join;
  const xdg = env['XDG_CONFIG_HOME'];
  if (xdg !== undefined && xdg.length > 0) {
    return pathJoin(xdg, HERDR_DIR, TEMPLATES_SUBDIR);
  }
  if (platform === 'win32') {
    const appData = env['APPDATA'];
    const base =
      appData !== undefined && appData.length > 0
        ? appData
        : win32.join(homeDir, 'AppData', 'Roaming');
    return win32.join(base, HERDR_DIR, TEMPLATES_SUBDIR);
  }
  return posix.join(homeDir, '.config', HERDR_DIR, TEMPLATES_SUBDIR);
};

export const inspectTemplates = async (
  deps: CliDeps,
  root: string,
  manifest: RepoManifest,
  options: { dir?: string; prefix?: string; line?: string } = {},
): Promise<TemplatesListResult> => {
  const targetDir = herdrTemplatesDirOf({ dir: options.dir });
  const sanitizedProject = sanitizedProjectOf(manifest.project);
  const { entries, warnings } = await compileOperators(
    deps,
    root,
    manifest,
    options,
  );
  const expectedFiles = new Set<string>();
  const templates: TemplateListEntry[] = [];

  for (const { operator, compiled } of entries) {
    expectedFiles.add(compiled.fileName);
    const filePath = join(targetDir, compiled.fileName);
    const existing = await readIfPresent(deps, filePath);
    let status: TemplateListStatus;
    if (existing === undefined) {
      status = 'missing';
    } else if (existing === compiled.content) {
      status = 'synced';
    } else if (parseHerdrTemplateMeta(existing)?.generatedBy === 'genba') {
      status = 'stale';
    } else {
      status = 'conflict';
    }
    templates.push({
      operator,
      name: compiled.name,
      fileName: compiled.fileName,
      path: filePath,
      status,
      ...(options.line !== undefined ? { line: options.line } : {}),
    });
  }

  for (const fileName of await listTemplateFiles(deps, targetDir)) {
    if (expectedFiles.has(fileName)) continue;
    const filePath = join(targetDir, fileName);
    const existing = await deps.fs.readText(filePath);
    const meta = parseHerdrTemplateMeta(existing);
    if (!isManagedForScope(meta, sanitizedProject, options.line)) continue;
    templates.push({
      ...(meta?.role !== undefined ? { operator: meta.role } : {}),
      name: fileName.slice(0, -3),
      fileName,
      path: filePath,
      status: 'orphaned',
      ...(meta?.line !== undefined ? { line: meta.line } : {}),
    });
  }

  return {
    dir: targetDir,
    line: options.line ?? null,
    templates,
    warnings,
  };
};

export const runTemplatesSync = async (
  deps: CliDeps,
  options: TemplatesSyncOptions,
): Promise<number> => {
  const root = await repoRootOf(deps);
  const manifest = await manifestOf(deps, root);
  const targetDir = herdrTemplatesDirOf({ dir: options.dir });
  const sanitizedProject = sanitizedProjectOf(manifest.project);
  const { entries, skipped, warnings } = await compileOperators(
    deps,
    root,
    manifest,
    options,
  );
  const templates: TemplateSyncEntry[] = [...skipped];
  const syncedFiles = new Set<string>();

  for (const { operator, agent, compiled } of entries) {
    syncedFiles.add(compiled.fileName);
    const filePath = join(targetDir, compiled.fileName);
    const existing = await readIfPresent(deps, filePath);
    const installed = await deps.catalog.isInstalled(agent.runner);
    if (!installed) {
      warnings.push(
        `${operator}: runner "${agent.runner}" is not installed locally`,
      );
    }

    if (existing === undefined) {
      if (!options.dryRun) {
        await deps.fs.writeText(filePath, compiled.content);
      }
      templates.push({
        operator,
        name: compiled.name,
        fileName: compiled.fileName,
        path: filePath,
        action: 'created',
      });
      continue;
    }

    if (existing === compiled.content) {
      templates.push({
        operator,
        name: compiled.name,
        fileName: compiled.fileName,
        path: filePath,
        action: 'unchanged',
      });
      continue;
    }

    if (parseHerdrTemplateMeta(existing)?.generatedBy === 'genba') {
      if (!options.dryRun) {
        await deps.fs.writeText(filePath, compiled.content);
      }
      templates.push({
        operator,
        name: compiled.name,
        fileName: compiled.fileName,
        path: filePath,
        action: 'updated',
      });
      continue;
    }

    const reason =
      'existing file is not managed by genba; refusing to overwrite';
    warnings.push(`${compiled.fileName}: ${reason}`);
    templates.push({
      operator,
      name: compiled.name,
      fileName: compiled.fileName,
      path: filePath,
      action: 'skipped',
      reason,
    });
  }

  if (options.prune) {
    for (const fileName of await listTemplateFiles(deps, targetDir)) {
      if (syncedFiles.has(fileName)) continue;
      const filePath = join(targetDir, fileName);
      const existing = await deps.fs.readText(filePath);
      const meta = parseHerdrTemplateMeta(existing);
      if (!isManagedForScope(meta, sanitizedProject, options.line)) continue;
      if (!options.dryRun) {
        await deps.fs.remove(filePath);
      }
      templates.push({
        operator: meta?.role ?? fileName.slice(0, -3),
        name: fileName.slice(0, -3),
        fileName,
        path: filePath,
        action: 'pruned',
      });
    }
  }

  const result: TemplatesSyncResult = {
    dir: targetDir,
    dryRun: options.dryRun,
    line: options.line ?? null,
    templates,
    warnings,
  };
  deps.out(
    options.json ? JSON.stringify(result, null, 2) : formatSyncSummary(result),
  );
  return EXIT.ok;
};

export const runTemplatesList = async (
  deps: CliDeps,
  options: TemplatesListOptions,
): Promise<number> => {
  const root = await repoRootOf(deps);
  const manifest = await manifestOf(deps, root);
  const result = await inspectTemplates(deps, root, manifest, options);
  deps.out(
    options.json ? JSON.stringify(result, null, 2) : formatListSummary(result),
  );
  return EXIT.ok;
};
