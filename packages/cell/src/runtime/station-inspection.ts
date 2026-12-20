import { join } from 'node:path';
import type { Evidence } from '@repo/contracts/orders.contract';
import type { InspectionStation } from '@repo/line/line';
import type { JobContext, Workspace } from './context.ts';
import { readIfPresent, runTracked, stationDirOf, tailOf } from './context.ts';
import type { StationRun } from './station-operator.ts';

const LOG_FILE = 'gate.log';
const WIP_MESSAGE =
  'chore(genba): work in progress\n\n- Checkpoint of unfinished work';

export const runInspectionStation = async (
  job: JobContext,
  workspace: Workspace,
  station: InspectionStation,
): Promise<StationRun> => {
  const logPath = join(stationDirOf(workspace, station.id), LOG_FILE);
  const readLog = async (): Promise<string> =>
    (await readIfPresent(job.fs, logPath)) ?? '';
  await job.fs.remove(logPath);
  // The cleanup below must never discard work, so commit any first.
  if (!(await job.git.isClean(workspace.path))) {
    await job.git.commitAll(workspace.path, WIP_MESSAGE);
  }
  const commands = station.exec;
  const tested = await job.git.headSha(workspace.path);
  const evidence: Evidence[] = [];
  try {
    for (const command of commands) {
      let retries = 0;
      for (;;) {
        if (retries > 0) {
          await job.git.discardChanges(workspace.path);
          await job.fs.appendText(
            logPath,
            `--- retry ${retries}/${station.flakyRetries}: ${command} ---\n`,
          );
          await job.note('gate retry', command);
        }
        await job.fs.appendText(logPath, `$ ${command}\n`);
        await job.note('gate start', command);
        const end = await runTracked(
          job,
          {
            command: 'sh',
            args: ['-c', command],
            cwd: workspace.path,
            env: {},
            inherit: job.manifest.envAllowlist,
            logPath,
          },
          station.timeoutMs,
        );
        if (end.kind === 'exited' && end.exitCode === 0) {
          evidence.push({
            kind: 'check',
            name: command,
            commit: tested,
            ...(retries > 0 ? { flaky: true, retries } : {}),
          });
          break;
        }
        const canRetry =
          end.kind === 'exited' &&
          end.exitCode !== 0 &&
          !job.signal.aborted &&
          retries < station.flakyRetries;
        if (!canRetry) {
          const cause =
            end.kind === 'exited' ? `exited ${end.exitCode}` : 'timed out';
          return {
            outcome: {
              kind: 'failed',
              feedback: `check \`${command}\` ${cause}\n${tailOf(await readLog())}`,
            },
          };
        }
        retries += 1;
      }
    }
    return {
      outcome: {
        kind: 'passed',
        summary:
          commands.length === 0
            ? 'no checks configured'
            : `${commands.length} check(s) passed`,
        evidence,
      },
    };
  } finally {
    // Checks may leave files behind; the next station starts from the committed tree.
    if (!job.signal.aborted) await job.git.discardChanges(workspace.path);
  }
};
