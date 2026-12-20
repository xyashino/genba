import { join } from 'node:path';
import { parseDocument, stringify } from 'yaml';
import { outgoingFindings } from '@repo/cell/domain/outgoing';
import type { PrInfo } from '@repo/cell/ports/forge.port';
import { checksOfLine, parseLine } from '@repo/line/line';
import type { LineDefinition } from '@repo/line/line';
import { DEFAULT_OPERATORS } from '@repo/line/manifest';
import type { HerdrMode, RepoManifest } from '@repo/line/manifest';
import type { ParsedOrder } from '@repo/line/order';
import {
  WORKTREES_DIR,
  isAssetName,
  linePathOf,
} from '@repo/line/runtime-paths';
import { describeFindings } from '@repo/line/secrets';
import { BUILTIN_LINES } from '../builtin/registry.ts';
import {
  CliError,
  manifestOf,
  realpathOf,
  repoRootOf,
} from '../cli/context.ts';
import type { CliDeps } from '../cli/context.ts';
import { requireDaemon } from '../cli/daemon-link.ts';
import { mapLimit } from '../cli/services/concurrency.ts';
import { herdrCheck } from '../cli/services/doctor-probes.ts';
import { allOrders } from '../cli/services/factory-queries.ts';
import { DETECTION_FILES, detectProject } from '../domain/detect-project.ts';
import { EXIT } from '../domain/exit-codes.ts';
import { runOrderOnce } from './main.ts';

const DEFAULT_LINE = 'rebase';
const NUMERIC_PR = /^\d+$/;
const PR_INFO_CONCURRENCY = 4;

export type RebaseOptions = {
  line?: string;
  dryRun: boolean;
  json: boolean;
};

export type RebaseOutcomeKind =
  'rebased-clean' | 'rebased-agent' | 'would-rebase' | 'skipped' | 'failed';

export type RebaseEntry = {
  pr: number;
  slug?: string;
  branch: string;
  baseBranch: string;
  status: RebaseOutcomeKind;
  reason?: string;
  url?: string;
};

export type RebaseReport = {
  dryRun: boolean;
  entries: RebaseEntry[];
};

type TargetPr = { slug?: string; info: PrInfo };

type ResolvedLine = {
  name: string;
  line: LineDefinition;
  fallbackLine?: { name: string; text: string };
};

type HerdrState = {
  checked: boolean;
  mode: HerdrMode;
  noted: boolean;
};

type LineTemplate = {
  name: string;
  description: string;
  operators?: Record<string, unknown>;
  changeover?: unknown;
  stations: { id: string; kind: string; exec?: string[] }[];
  deliver: unknown;
};

const detectVerify = async (
  deps: CliDeps,
  root: string,
): Promise<readonly string[]> => {
  const entries = await Promise.all(
    DETECTION_FILES.map(async (name) => [
      name,
      deps.readTextIfPresent(join(root, name)),
    ]),
  );
  return detectProject(
    Object.fromEntries(entries) as Record<string, string | undefined>,
  ).verify;
};

const resolveRebaseLine = async (
  deps: CliDeps,
  root: string,
  manifest: RepoManifest,
  requestedName?: string,
): Promise<ResolvedLine> => {
  const name = requestedName ?? DEFAULT_LINE;
  if (!isAssetName(name)) {
    throw new CliError(`--line "${name}": invalid line name`);
  }
  const existing = deps.readTextIfPresent(join(root, linePathOf(name)));
  if (existing !== undefined) {
    return { name, line: parseLine(existing, manifest.operators) };
  }
  if (name !== DEFAULT_LINE) {
    throw new CliError(`--line "${name}": ${linePathOf(name)} does not exist`);
  }
  const defaultText = deps.readTextIfPresent(
    join(root, linePathOf(manifest.defaults.line)),
  );
  const defaultLine =
    defaultText === undefined
      ? undefined
      : parseLine(defaultText, manifest.operators);
  const defaultChecks =
    defaultLine === undefined ? [] : checksOfLine(defaultLine);
  const verify =
    defaultChecks.length > 0 ? defaultChecks : await detectVerify(deps, root);

  const doc = parseDocument(BUILTIN_LINES.rebase).toJS() as LineTemplate;
  for (const station of doc.stations) {
    if (station.kind === 'inspection') station.exec = [...verify];
  }
  if (!Object.hasOwn(manifest.operators, 'rebaser')) {
    const fallbackRunner = manifest.operators['builder']?.runner;
    const baseRebaser = { ...DEFAULT_OPERATORS['rebaser'] };
    if (fallbackRunner !== undefined && fallbackRunner !== baseRebaser.runner) {
      baseRebaser.runner = fallbackRunner;
      delete baseRebaser.model;
    }
    doc.operators = { ...doc.operators, rebaser: baseRebaser };
  }
  if (defaultLine?.changeover.worktree !== undefined) {
    doc.changeover = {
      worktree: {
        timeout: `${Math.ceil(defaultLine.changeover.worktree.timeoutMs / 1000)}s`,
        exec: [...defaultLine.changeover.worktree.exec],
      },
    };
  }
  const text = stringify(doc, { aliasDuplicateObjects: false });
  return {
    name,
    line: parseLine(text, manifest.operators),
    fallbackLine: { name, text },
  };
};

const resolveTargets = async (
  deps: CliDeps,
  root: string,
  manifest: RepoManifest,
  target?: string,
): Promise<{ explicit: boolean; targets: TargetPr[] }> => {
  const forge = deps.forgeOf(manifest);
  if (target !== undefined && NUMERIC_PR.test(target)) {
    const info = await forge.getPrInfo(root, Number(target));
    return { explicit: true, targets: [{ info }] };
  }
  const { api } = await requireDaemon(deps);
  const orders = await allOrders(api);
  if (target !== undefined) {
    const order = orders.find((entry) => entry.slug === target);
    if (order === undefined) {
      throw new CliError(`order "${target}" not found`);
    }
    if (order.status !== 'delivered' || order.prNumber === null) {
      throw new CliError(
        `order "${target}" is not a delivered order with a PR`,
      );
    }
    const info = await forge.getPrInfo(root, order.prNumber);
    return { explicit: true, targets: [{ slug: order.slug, info }] };
  }
  const delivered = orders.filter(
    (order): order is typeof order & { prNumber: number } =>
      order.status === 'delivered' && order.prNumber !== null,
  );
  const targets = await mapLimit(
    delivered,
    PR_INFO_CONCURRENCY,
    async (order) => ({
      slug: order.slug,
      info: await forge.getPrInfo(root, order.prNumber),
    }),
  );
  return { explicit: false, targets };
};

const dryRunEntry = (
  { slug, info }: TargetPr,
  explicit: boolean,
): RebaseEntry => {
  const base = {
    pr: info.number,
    ...(slug === undefined ? {} : { slug }),
    branch: info.headBranch,
    baseBranch: info.baseBranch,
    url: info.url,
  };
  if (info.state !== 'open') {
    return { ...base, status: 'skipped', reason: `PR is ${info.state}` };
  }
  if (info.mergeable === 'conflicting') {
    return { ...base, status: 'would-rebase', reason: 'conflicting' };
  }
  if (explicit) {
    return { ...base, status: 'would-rebase', reason: 'explicit target' };
  }
  return {
    ...base,
    status: 'skipped',
    reason:
      info.mergeable === 'mergeable' ? 'no conflicts' : 'mergeable unknown',
  };
};

const runCommands = async (
  deps: CliDeps,
  cwd: string,
  commands: readonly string[],
  label: string,
): Promise<string | null> => {
  for (const command of commands) {
    const result = await deps.process.run('sh', ['-c', command], cwd);
    if (result.exitCode !== 0) {
      return `${label} failed: ${command}`;
    }
  }
  return null;
};

const conflictOrderOf = (
  info: PrInfo,
  lineName: string,
  conflictFiles: readonly string[],
  commitSummaries: readonly string[],
): ParsedOrder => ({
  slug: `rebase-pr-${info.number}`,
  title: `Rebase PR #${info.number} (${info.headBranch} onto ${info.baseBranch})`,
  body: [
    `Rebase PR #${info.number} (${info.url}) from \`${info.headBranch}\` onto \`origin/${info.baseBranch}\`.`,
    '',
    '## Conflicted files',
    ...(conflictFiles.length > 0
      ? conflictFiles.map((file) => `- ${file}`)
      : ['- (none reported)']),
    '',
    '## PR commits',
    ...(commitSummaries.length > 0
      ? commitSummaries.map((line) => `- ${line}`)
      : ['- (none)']),
  ].join('\n'),
  line: lineName,
  type: null,
  priority: 'high',
  parentSlug: null,
  planId: null,
  status: 'queued',
});

const resolveHerdr = async (
  deps: CliDeps,
  root: string,
  configured: HerdrMode,
  state: HerdrState,
): Promise<HerdrMode> => {
  if (configured === false) return false;
  if (!state.checked) {
    const check = await herdrCheck(deps, root, configured);
    state.checked = true;
    state.mode = check.level === 'ok' ? configured : false;
  }
  if (state.mode === false && !state.noted) {
    state.noted = true;
    deps.err('herdr server is not running; running rebase in headless mode');
  }
  return state.mode;
};

const linesFrom = (stdout: string): string[] =>
  stdout
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

const rebaseTarget = async (
  deps: CliDeps,
  root: string,
  resolved: ResolvedLine,
  configuredHerdr: HerdrMode,
  { slug, info }: TargetPr,
  explicit: boolean,
  herdrState: HerdrState,
): Promise<RebaseEntry> => {
  const base = {
    pr: info.number,
    ...(slug === undefined ? {} : { slug }),
    branch: info.headBranch,
    baseBranch: info.baseBranch,
    url: info.url,
  };
  if (info.state !== 'open') {
    return { ...base, status: 'skipped', reason: `PR is ${info.state}` };
  }
  if (!explicit && info.mergeable !== 'conflicting') {
    return {
      ...base,
      status: 'skipped',
      reason:
        info.mergeable === 'mergeable' ? 'no conflicts' : 'mergeable unknown',
    };
  }

  await deps.git.fetch(root, info.baseBranch);
  await deps.git.fetch(root, info.headBranch);
  const baseRef = `origin/${info.baseBranch}`;
  const headRef = `origin/${info.headBranch}`;
  const revParse = await deps.process.run('git', ['rev-parse', headRef], root);
  const replacesSha =
    revParse.exitCode === 0 && revParse.stdout.trim() !== ''
      ? revParse.stdout.trim()
      : info.headSha;

  const { behind } = await deps.git.aheadBehind(root, baseRef, headRef);
  if (behind === 0 && info.mergeable !== 'conflicting') {
    return { ...base, status: 'skipped', reason: 'up to date' };
  }

  const rebaseSlug = `rebase-pr-${info.number}`;
  const worktree = join(root, WORKTREES_DIR, rebaseSlug);
  if (await deps.fs.exists(worktree)) {
    await deps.git.worktreeRemove(root, worktree);
  }
  await deps.process.run('git', ['worktree', 'prune'], root);
  const added = await deps.process.run(
    'git',
    ['worktree', 'add', '-B', info.headBranch, worktree, headRef],
    root,
  );
  if (added.exitCode !== 0) {
    return {
      ...base,
      status: 'failed',
      reason: added.stderr.trim() || 'failed to create rebase worktree',
    };
  }

  let outcome: 'clean' | 'conflict';
  try {
    outcome = await deps.git.rebase(worktree, baseRef);
  } catch (error) {
    await deps.git.worktreeRemove(root, worktree).catch(() => undefined);
    return {
      ...base,
      status: 'failed',
      reason: error instanceof Error ? error.message : String(error),
    };
  }

  if (outcome === 'clean') {
    try {
      const worktreeHook = resolved.line.changeover.worktree;
      if (worktreeHook !== undefined) {
        const failure = await runCommands(
          deps,
          worktree,
          worktreeHook.exec,
          'changeover.worktree',
        );
        if (failure !== null) {
          return { ...base, status: 'failed', reason: failure };
        }
      }
      const gateFailure = await runCommands(
        deps,
        worktree,
        checksOfLine(resolved.line),
        'quality-gate',
      );
      if (gateFailure !== null) {
        return { ...base, status: 'failed', reason: gateFailure };
      }
      const mergeBase = await deps.git.mergeBase(worktree, baseRef);
      const commits = await deps.git.commitsSince(worktree, mergeBase);
      const findings = outgoingFindings(commits, []);
      if (findings.length > 0) {
        return {
          ...base,
          status: 'failed',
          reason: `secret found, nothing pushed: ${describeFindings(findings)}`,
        };
      }
      await deps.git.push(worktree, info.headBranch, replacesSha);
      return { ...base, status: 'rebased-clean' };
    } catch (error) {
      return {
        ...base,
        status: 'failed',
        reason: error instanceof Error ? error.message : String(error),
      };
    } finally {
      await deps.git.worktreeRemove(root, worktree).catch(() => undefined);
    }
  }

  const conflictOut = await deps.process.run(
    'git',
    ['diff', '--name-only', '--diff-filter=U'],
    worktree,
  );
  const logOut = await deps.process.run(
    'git',
    ['log', '--oneline', `${baseRef}..${replacesSha}`],
    root,
  );
  const order = conflictOrderOf(
    info,
    resolved.name,
    linesFrom(conflictOut.stdout),
    linesFrom(logOut.stdout),
  );
  const herdr = await resolveHerdr(deps, root, configuredHerdr, herdrState);
  const code = await runOrderOnce(deps, order, {
    deliver: true,
    baseRef: info.baseBranch,
    branch: info.headBranch,
    replacesSha,
    skipOrderRemoval: true,
    allowExistingBranch: true,
    herdr,
    fallbackLine: resolved.fallbackLine,
  });
  return code === EXIT.ok
    ? { ...base, status: 'rebased-agent' }
    : { ...base, status: 'failed', reason: 'rebase line failed' };
};

const emitReport = (
  deps: CliDeps,
  report: RebaseReport,
  json: boolean,
): void => {
  if (json) {
    deps.out(JSON.stringify(report, null, 2));
    return;
  }
  if (report.entries.length === 0) {
    deps.out('nothing to rebase');
    return;
  }
  const lines = report.entries.map((entry) => {
    const label =
      entry.slug === undefined
        ? `PR #${entry.pr} (${entry.branch})`
        : `${entry.slug} (PR #${entry.pr})`;
    return entry.reason === undefined
      ? `${label}: ${entry.status}`
      : `${label}: ${entry.status} (${entry.reason})`;
  });
  deps.out(lines.join('\n'));
};

export const runRebase = async (
  deps: CliDeps,
  target: string | undefined,
  options: RebaseOptions,
): Promise<number> => {
  const root = realpathOf(deps, await repoRootOf(deps));
  const manifest = await manifestOf(deps, root);
  const resolved = await resolveRebaseLine(deps, root, manifest, options.line);
  const { explicit, targets } = await resolveTargets(
    deps,
    root,
    manifest,
    target,
  );

  if (options.dryRun) {
    const entries = targets.map((item) => dryRunEntry(item, explicit));
    emitReport(deps, { dryRun: true, entries }, options.json);
    return EXIT.ok;
  }

  const herdrState: HerdrState = {
    checked: false,
    mode: false,
    noted: false,
  };
  const entries: RebaseEntry[] = [];
  for (const item of targets) {
    entries.push(
      await rebaseTarget(
        deps,
        root,
        resolved,
        manifest.herdr,
        item,
        explicit,
        herdrState,
      ),
    );
  }
  emitReport(deps, { dryRun: false, entries }, options.json);
  return entries.some((entry) => entry.status === 'failed')
    ? EXIT.refused
    : EXIT.ok;
};
