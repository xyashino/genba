import { join, relative } from 'node:path';
import { runFailuresPathOf } from '@repo/line/cells';
import { memoryOperatorOf } from '@repo/line/manifest';
import { matchingMemoryPages, parseMemoryPage } from '@repo/line/memory';
import type { MemoryPage } from '@repo/line/memory';
import { toPosixPath } from '@repo/line/runtime-paths';
import type { JobContext, Workspace } from './context.ts';
import { readIfPresent } from './context.ts';
import { orNone } from './prompt.ts';
import { runAgent } from './station-operator.ts';

const MEMORY_STATION_ID = 'memory';
const MEMORY_COMMIT =
  'docs(memory): update repo memory\n\n- Update repo memory for delivered order';

const memoryPagesOf = async (
  job: JobContext,
  workspace: Workspace,
  memoryDir: string,
): Promise<MemoryPage[]> => {
  const files = (await job.fs.filesAt(join(workspace.path, memoryDir))).filter(
    (file) => file.endsWith('.md'),
  );
  return Promise.all(
    files.map(async (file) =>
      parseMemoryPage(
        toPosixPath(relative(workspace.path, file)),
        await job.fs.readText(file),
      ),
    ),
  );
};

const failuresOf = async (
  job: JobContext,
  orderId: string,
): Promise<string[]> => {
  const text = await readIfPresent(
    job.fs,
    join(job.repoRoot, runFailuresPathOf(orderId)),
  );
  return text ? text.split('\n').filter(Boolean) : [];
};

const briefOf = (
  title: string,
  body: string,
  changedPaths: readonly string[],
  touchedPages: readonly MemoryPage[],
): string => {
  const sections = [
    `# ${title}\n\n${body}`.trim(),
    ...(changedPaths.length > 0
      ? [
          `## Changed Files\n\n${changedPaths.map((path) => `- \`${path}\``).join('\n')}`,
        ]
      : []),
    ...(touchedPages.length > 0
      ? [
          `## Potentially Stale Memory Pages\n\n${touchedPages.map((page) => `- \`${page.path}\`${page.verifiedAt ? ` (verifiedAt ${page.verifiedAt})` : ''}`).join('\n')}`,
        ]
      : []),
  ];
  return sections.join('\n\n');
};

const warningOf = (
  outcome: Awaited<ReturnType<typeof runAgent>>['outcome'],
): string => {
  if (outcome.kind === 'blocked') return outcome.reason;
  if (outcome.kind === 'failed') return outcome.feedback;
  if (outcome.kind === 'env_error') return outcome.detail;
  return outcome.kind;
};

export const runMemoryAutoUpdate = async (
  job: JobContext,
  workspace: Workspace,
): Promise<string | undefined> => {
  const { memory } = job.manifest;
  if (!memory.enabled || !memory.autoUpdate) return undefined;
  const { order } = job.assignment;
  const changedPaths = await job.git.changedPaths(
    workspace.path,
    workspace.baseSha,
  );
  const failures = await failuresOf(job, order.id);
  const touched = matchingMemoryPages(
    await memoryPagesOf(job, workspace, memory.dir),
    changedPaths,
  );
  const beforeSha = await job.git.headSha(workspace.path);
  const diff = await job.git.diffSince(workspace.path, workspace.baseSha);
  const { outcome } = await runAgent(job, {
    workspace,
    stationId: MEMORY_STATION_ID,
    agent: memoryOperatorOf(job.manifest),
    inputs: {
      order: briefOf(order.title, order.body, changedPaths, touched),
      checks: orNone(''),
      feedback: orNone(failures.join('\n')),
      diff: orNone(diff),
    },
    stationInputs: [],
    verbs: ['done', 'block "<reason>"'],
    accept: (request) => {
      if (request.verb === 'block') {
        return { kind: 'blocked', reason: request.reason };
      }
      return request.verb === 'done'
        ? { kind: 'passed', summary: request.summary }
        : null;
    },
  });
  if (outcome.kind !== 'passed') {
    await job.git.resetHard(workspace.path, beforeSha);
    await job.git.discardChanges(workspace.path);
    return `memory auto-update skipped: ${warningOf(outcome)}`;
  }
  if (!(await job.git.isClean(workspace.path))) {
    await job.git.commitAll(workspace.path, MEMORY_COMMIT);
  }
  return undefined;
};
