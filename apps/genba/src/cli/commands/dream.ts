import { join, relative } from 'node:path';
import type { ParsedOrder } from '@repo/line/order';
import {
  RUNS_DIR,
  dreamMarkPathOf,
  orderRunsDirOf,
  runSummaryPathOf,
} from '@repo/line/cells';
import { orderBranchOf } from '@repo/line/branch';
import {
  DECISIONS_DIR,
  DECISION_LEDGER_FILE,
  SESSIONS_DIR,
} from '@repo/line/runtime-paths';
import { decisionSyncOf, pendingDecisionsOf } from '@repo/cell/domain/memory';
import {
  DREAM_LINE,
  parseRunSummary,
  parseMemoryPage,
} from '@repo/line/memory';
import type { RunSummary } from '@repo/line/memory';
import type { ForgePort } from '@repo/cell/probes';
import { z } from 'zod';
import type { CliDeps } from '../context.ts';
import { manifestOf, repoRootOf } from '../context.ts';

const MS_PER_DAY = 86_400_000;
const dreamMarkSchema = z.object({
  recordedAt: z.string(),
  prNumber: z.number().int().positive(),
});

export type DreamOptions = {
  now: boolean;
  dryRun: boolean;
  json: boolean;
};

export type ExecuteDreamOrder = (
  deps: CliDeps,
  order: ParsedOrder,
) => Promise<number>;

type Run = {
  orderId: string;
  summary: RunSummary;
  markdown: string;
};

type RunState =
  'ready' | 'open' | 'consolidating' | 'closed' | 'expired' | 'kept' | 'noPr';

type DreamReport = {
  threshold: number;
  ready: string[];
  open: string[];
  consolidating: string[];
  cleanedClosed: string[];
  expired: string[];
  skippedNoPr: string[];
  pendingDecisions: number;
  consolidated: boolean;
  consolidatedRuns: string[];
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

const pendingDecisionLinesOf = async (
  deps: CliDeps,
  root: string,
  memoryDir: string,
): Promise<string[]> => {
  const sync = await decisionSyncOf(deps.fs, root, memoryDir);
  return pendingDecisionsOf(sync).map((name) => {
    const next = sync.replacedBy.get(name);
    const path = `\`${DECISIONS_DIR}/${name}.md\``;
    return next === undefined
      ? `- ${path}`
      : `- ${path} (replaced by \`${DECISIONS_DIR}/${next}.md\`)`;
  });
};

const sessionPathOf = (memoryDir: string, orderId: string): string =>
  `${memoryDir}/${SESSIONS_DIR}/${orderId}.md`;

const buildDreamBody = async (
  deps: CliDeps,
  root: string,
  memoryDir: string,
  runs: readonly Run[],
  decisions: readonly string[],
): Promise<string> => {
  const headSha = await headShortShaOf(deps, root);
  const stale = await stalenessNotesOf(deps, root, memoryDir);
  const sections = [
    '## Objective',
    `Consolidate durable repo knowledge from ${runs.length} run(s) into \`${memoryDir}/\`. Current \`HEAD\` is \`${headSha}\`.`,
    ...(runs.length > 0 ? ['## Runs'] : []),
    ...runs.map(({ orderId, summary, markdown }) =>
      [
        `### ${summary.slug} (${summary.prNumber === undefined ? 'escalated, not merged' : `PR #${summary.prNumber}`})`,
        `Write the session summary to \`${sessionPathOf(memoryDir, orderId)}\`.`,
        markdown.trim(),
      ].join('\n\n'),
    ),
    ...(decisions.length > 0
      ? [
          '## Decisions To Record',
          `Give each one a record in \`${memoryDir}/${DECISION_LEDGER_FILE}\`.`,
          decisions.join('\n'),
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
    `ready: ${report.ready.length}/${report.threshold}, open: ${report.open.length}, awaiting memory PR: ${report.consolidating.length}, cleaned closed: ${report.cleanedClosed.length}, expired: ${report.expired.length}, decisions to record: ${report.pendingDecisions}`,
    ...(report.consolidated
      ? [`consolidated: ${report.consolidatedRuns.join(', ')}`]
      : []),
  ];
  deps.out(lines.join('\n'));
};

const loadRuns = async (deps: CliDeps, root: string): Promise<Run[]> => {
  const runsRoot = join(root, RUNS_DIR);
  if (!(await deps.fs.exists(runsRoot))) return [];
  const runs: Run[] = [];
  for (const orderId of (await deps.fs.list(runsRoot)).sort()) {
    const summaryPath = join(root, runSummaryPathOf(orderId));
    if (!(await deps.fs.exists(summaryPath))) continue;
    const markdown = await deps.fs.readText(summaryPath);
    const summary = parseRunSummary(markdown);
    if (summary !== null) runs.push({ orderId, summary, markdown });
  }
  return runs;
};

// A mark from an older summary is void: the order ran again after that dream.
const dreamPrOf = async (
  deps: CliDeps,
  root: string,
  { orderId, summary }: Run,
): Promise<number | null> => {
  const path = join(root, dreamMarkPathOf(orderId));
  if (!(await deps.fs.exists(path))) return null;
  const mark = dreamMarkSchema.safeParse(
    JSON.parse(await deps.fs.readText(path)),
  );
  return mark.success && mark.data.recordedAt === summary.recordedAt
    ? mark.data.prNumber
    : null;
};

const stateOf = async (
  deps: CliDeps,
  root: string,
  forge: ForgePort,
  run: Run,
  keepRunsDays: number,
): Promise<RunState> => {
  const { summary } = run;
  const age = Date.now() - Date.parse(summary.recordedAt);
  const aged = age >= keepRunsDays * MS_PER_DAY ? 'expired' : 'kept';
  // A dream's own run teaches nothing new and would count toward the next dream.
  if (summary.line === DREAM_LINE) {
    const open =
      summary.prNumber !== undefined &&
      (await forge.getPrStatus(root, summary.prNumber)) === 'open';
    return open ? 'kept' : aged;
  }
  const dreamPr = await dreamPrOf(deps, root, run);
  if (dreamPr !== null) {
    const status = await forge.getPrStatus(root, dreamPr);
    if (status === 'merged') return aged;
    if (status === 'open') return 'consolidating';
  }
  if (summary.outcome === 'escalated') return 'ready';
  if (summary.prNumber === undefined) return 'noPr';
  const status = await forge.getPrStatus(root, summary.prNumber);
  return status === 'merged' ? 'ready' : status;
};

// Only runs whose session summary reached the dream branch are marked; the rest run again.
const markConsolidated = async (
  deps: CliDeps,
  root: string,
  memoryDir: string,
  slug: string,
  runs: readonly Run[],
): Promise<string[]> => {
  const prNumber = (await loadRuns(deps, root)).find(
    (run) => run.summary.slug === slug,
  )?.summary.prNumber;
  if (runs.length === 0) return [];
  if (prNumber === undefined) {
    deps.err('dream opened no pull request: the runs stay for the next dream');
    return [];
  }
  const marked: string[] = [];
  for (const { orderId, summary } of runs) {
    const session = sessionPathOf(memoryDir, orderId);
    const found = await deps.process.run(
      'git',
      ['cat-file', '-e', `${orderBranchOf(slug)}:${session}`],
      root,
    );
    if (found.exitCode !== 0) {
      deps.err(`${session} is missing: ${orderId} stays for the next dream`);
      continue;
    }
    await deps.fs.writeText(
      join(root, dreamMarkPathOf(orderId)),
      `${JSON.stringify({ recordedAt: summary.recordedAt, prNumber })}\n`,
    );
    marked.push(orderId);
  }
  return marked;
};

/**
 * Consolidates merged and escalated runs into repo memory. Closed runs are removed;
 * consolidated runs stay until their memory PR merged and `keepRunsDays` passed.
 */
export const runDream = async (
  deps: CliDeps,
  options: DreamOptions,
  executeOrder: ExecuteDreamOrder,
): Promise<number> => {
  const root = await repoRootOf(deps);
  const manifest = await manifestOf(deps, root);
  const forge = deps.forgeOf(manifest);
  const { everyMerged: threshold, keepRunsDays } = manifest.dream;

  const byState: Record<RunState, Run[]> = {
    ready: [],
    open: [],
    consolidating: [],
    closed: [],
    expired: [],
    kept: [],
    noPr: [],
  };
  for (const run of await loadRuns(deps, root)) {
    byState[await stateOf(deps, root, forge, run, keepRunsDays)].push(run);
  }
  if (!options.dryRun) {
    for (const { orderId } of [...byState.closed, ...byState.expired]) {
      await deps.fs.removeDir(join(root, orderRunsDirOf(orderId)));
    }
  }

  const decisions = await pendingDecisionLinesOf(deps, root, manifest.memory);
  const idsOf = (state: RunState): string[] =>
    byState[state].map((run) => run.orderId);
  const report: DreamReport = {
    threshold,
    ready: idsOf('ready'),
    open: idsOf('open'),
    consolidating: idsOf('consolidating'),
    cleanedClosed: idsOf('closed'),
    expired: idsOf('expired'),
    skippedNoPr: idsOf('noPr'),
    pendingDecisions: decisions.length,
    consolidated: false,
    consolidatedRuns: [],
  };

  const runs = byState.ready;
  // Decisions alone start a dream only on request, which also backfills old ones.
  const due = options.now
    ? runs.length > 0 || decisions.length > 0
    : runs.length >= threshold;
  if (!due || options.dryRun) {
    emitReport(deps, report, options.json);
    return 0;
  }

  const order: ParsedOrder = {
    slug: dreamSlugOf(new Date()),
    title: `docs(memory): consolidate ${runs.length} run(s) and ${decisions.length} decision(s)`,
    body: await buildDreamBody(deps, root, manifest.memory, runs, decisions),
    line: DREAM_LINE,
    priority: 'low',
    parentSlug: null,
    planId: null,
    status: 'queued',
  };

  const exitCode = await executeOrder(deps, order);
  const consolidatedRuns =
    exitCode === 0
      ? await markConsolidated(deps, root, manifest.memory, order.slug, runs)
      : [];

  emitReport(
    deps,
    { ...report, consolidated: exitCode === 0, consolidatedRuns },
    options.json,
  );
  return exitCode;
};
