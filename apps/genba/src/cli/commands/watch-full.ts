import { isCellId } from '@repo/line/cells';
import { renderEntry, renderHeader } from '@repo/line/timeline';
import type { TimelineFilter } from '@repo/line/timeline';
import { EXIT } from '../../domain/exit-codes.ts';
import type { CliDeps } from '../context.ts';
import { CliError, isTtyOf, onSignalOf, repoRootOf } from '../context.ts';
import { timelineReader } from '../services/timeline-reader.ts';

const POLL_MS = 500;
const CLEAR_SCREEN = '\x1b[2J\x1b[3J\x1b[H';

export type WatchFullOptions = {
  clear?: boolean;
};

export const runWatchFull = async (
  deps: CliDeps,
  filter: TimelineFilter,
  options: WatchFullOptions = {},
): Promise<number> => {
  if (filter.cell !== undefined && !isCellId(filter.cell)) {
    throw new CliError(`--cell takes a name like cell-1, found ${filter.cell}`);
  }
  const root = await repoRootOf(deps);
  const read = timelineReader(deps.fs, root, filter);
  const color = isTtyOf(deps);
  const stop = new AbortController();
  const off = onSignalOf(deps, 'SIGINT', () => stop.abort());
  if (options.clear && color) deps.out(CLEAR_SCREEN);
  deps.out(renderHeader(filter, color));
  try {
    while (!stop.signal.aborted) {
      for (const entry of await read()) deps.out(renderEntry(entry, color));
      await new Promise((done) => setTimeout(done, POLL_MS));
    }
  } finally {
    off();
  }
  return EXIT.ok;
};
