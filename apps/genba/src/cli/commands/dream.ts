import { join, relative } from 'node:path';
import type { ParsedOrder } from '@repo/line/order';
import { RUNS_DIR, orderRunsDirOf, runSummaryPathOf } from '@repo/line/cells';
import { DECISIONS_DIR } from '@repo/line/runtime-paths';
import { parseRunSummary, parseMemoryPage } from '@repo/line/memory';
import type { RunSummary } from '@repo/line/memory';
import type { CliDeps } from '../context.ts';
import { manifestOf, repoRootOf } from '../context.ts';

const DREAM_LINE = 'dream';
const RECENT_DECISIONS = 20;

export type DreamOptions = {
  now: boolean;
  dryRun: boolean;
  json: boolean;
};

export type ExecuteDreamOrder = (
  deps: CliDeps,
  order: ParsedOrder,
) => Promise<number>;

type MergedRun = {
  orderId: string;
  summary: RunSummary;
  markdown: string;
};

type DreamReport = {
  threshold: number;
  merged: string[];
  open: string[];
  cleanedClosed: string[];
  skippedNoPr: string[];
  consolidated: boolean;
  cleanedConsolidated: string[];
};

const pad2 = (value: number): string => String(value).padStart(2, '0');

const dreamSlugOf = (now: Date): string =>
  `dream-${now.getUTCFullYear()}${pad2(now.getUTCMonth() + 1)}${pad2(now.getUTCDate())}-${pad2(now.getUTCHours())}${pad2(now.getUTCMinutes())}${pad2(now.getUTCSeconds())}`;

const headShortShaOf = async (deps: CliDeps, root: string): Promise<string> => {
  const result = await deps.process.run(
    'git',
    ['rev-parse', '--short', 'HEAD'],
    root,
  );
  return result.exitCode === 0 ? result.stdout.trim() : 'unknown';
};

const stalenessNotesOf = async (
  deps: CliDeps,
  root: string,
  memoryDir: string,
): Promise<string[]> => {
  const files = (await deps.fs.filesAt(join(root, memoryDir))).filter((file) =>
    file.endsWith('.md'),
  );
  const notes: string[] = [];
  for (const file of files) {
    const rel = relative(root, file).replaceAll('\\', '/');
    const page = parseMemoryPage(rel, await deps.fs.readText(file));
    if (!page.verifiedAt || page.paths.length === 0) continue;
    const args = [
      'diff',
      '--stat',
      `${page.verifiedAt}..HEAD`,
      '--',
      ...page.paths,
    ];
    const diff = await deps.process.run('git', args, root);
    if (diff.exitCode === 0 && diff.stdout.trim().length > 0) {
      notes.push(
        `### ${rel} (verifiedAt ${page.verifiedAt})\n\n${diff.stdout.trim()}`,
      );
    }
  }
  return notes;
};

const recentDecisionsOf = async (
  deps: CliDeps,
  root: string,
): Promise<string[]> => {
  const dir = join(root, DECISIONS_DIR);
  if (!(await deps.fs.exists(dir))) return [];
  const entries = (await deps.fs.list(dir))
    .filter((name) => name.endsWith('.md'))
    .sort()
    .slice(-RECENT_DECISIONS);
  return entries.map((name) => `${DECISIONS_DIR}/${name}`);
};

const buildDreamBody = async (
  deps: CliDeps,
  root: string,
  memoryDir: string,
  merged: readonly MergedRun[],
): Promise<string> => {
  const headSha = await headShortShaOf(deps, root);
  const decisions = await recentDecisionsOf(deps, root);
  const stale = await stalenessNotesOf(deps, root, memoryDir);
  const sections = [
    '## Objective',
    `Consolidate durable repo knowledge from ${merged.length} merged run(s) into \`${memoryDir}/\`. Current \`HEAD\` is \`${headSha}\`.`,
    '## Merged Runs',
    ...merged.map(
      ({ summary, markdown }) =>
        `### ${summary.slug} (PR #${summary.prNumber})\n\n${markdown.trim()}`,
    ),
    ...(decisions.length > 0
      ? [
          '## Recent Decision Records',
          decisions.map((path) => `- \`${path}\``).join('\n'),
        ]
      : []),
    ...(stale.length > 0
      ? ['## Potentially Stale Memory Pages', ...stale]
      : []),
  ];
  return sections.join('\n\n');
};

const emitReport = (
  deps: CliDeps,
  report: DreamReport,
  json: boolean,
): void => {
  if (json) {
    deps.out(JSON.stringify(report, null, 2));
    return;
  }
  const lines = [
    `merged: ${report.merged.length}/${report.threshold}, open: ${report.open.length}, cleaned closed: ${report.cleanedClosed.length}`,
    ...(report.consolidated
      ? [`consolidated and cleaned: ${report.cleanedConsolidated.join(', ')}`]
      : []),
  ];
  deps.out(lines.join('\n'));
};

/** Consolidates merged local runs into `.genba/memory/` and cleans up closed or consolidated runs. */
export const runDream = async (
  deps: CliDeps,
  options: DreamOptions,
  executeOrder: ExecuteDreamOrder,
): Promise<number> => {
  const root = await repoRootOf(deps);
  const manifest = await manifestOf(deps, root);
  const forge = deps.forgeOf(manifest);
  const runsRoot = join(root, RUNS_DIR);
  const orderIds = (await deps.fs.exists(runsRoot))
    ? (await deps.fs.list(runsRoot)).sort()
    : [];

  const merged: MergedRun[] = [];
  const open: string[] = [];
  const cleanedClosed: string[] = [];
  const skippedNoPr: string[] = [];

  for (const orderId of orderIds) {
    const summaryPath = join(root, runSummaryPathOf(orderId));
    if (!(await deps.fs.exists(summaryPath))) continue;
    const markdown = await deps.fs.readText(summaryPath);
    const summary = parseRunSummary(markdown);
    if (summary === null) continue;
    if (summary.prNumber === undefined) {
      skippedNoPr.push(orderId);
      continue;
    }
    const status = await forge.getPrStatus(root, summary.prNumber);
    if (status === 'closed') {
      if (!options.dryRun) {
        await deps.fs.removeDir(join(root, orderRunsDirOf(orderId)));
      }
      cleanedClosed.push(orderId);
    } else if (status === 'open') {
      open.push(orderId);
    } else {
      merged.push({ orderId, summary, markdown });
    }
  }

  const threshold = manifest.dream.everyMerged;
  const ready =
    merged.length > 0 && (options.now || merged.length >= threshold);
  if (!ready || options.dryRun) {
    emitReport(
      deps,
      {
        threshold,
        merged: merged.map((item) => item.orderId),
        open,
        cleanedClosed,
        skippedNoPr,
        consolidated: false,
        cleanedConsolidated: [],
      },
      options.json,
    );
    return 0;
  }

  const order: ParsedOrder = {
    slug: dreamSlugOf(new Date()),
    title: `docs(memory): consolidate knowledge from ${merged.length} merged run${merged.length === 1 ? '' : 's'}`,
    body: await buildDreamBody(deps, root, manifest.memory, merged),
    line: DREAM_LINE,
    priority: 'low',
    parentSlug: null,
    planId: null,
    status: 'queued',
  };

  const exitCode = await executeOrder(deps, order);
  const cleanedConsolidated: string[] = [];
  if (exitCode === 0) {
    for (const item of merged) {
      await deps.fs.removeDir(join(root, orderRunsDirOf(item.orderId)));
      cleanedConsolidated.push(item.orderId);
    }
  }

  emitReport(
    deps,
    {
      threshold,
      merged: merged.map((item) => item.orderId),
      open,
      cleanedClosed,
      skippedNoPr,
      consolidated: exitCode === 0,
      cleanedConsolidated,
    },
    options.json,
  );
  return exitCode;
};
