import { join } from 'node:path';
import {
  CELLS_DIR,
  crashPathOf,
  isCellId,
  timelinePathOf,
} from '@repo/line/cells';
import { parseTimelineLine, matchesFilter } from '@repo/line/timeline';
import type { TimelineEntry, TimelineFilter } from '@repo/line/timeline';
import type { FsPort } from '@repo/host/ports/fs.port';

const linesOf = async (fs: FsPort, path: string): Promise<string[]> => {
  try {
    return (await fs.readText(path)).split('\n').filter(Boolean);
  } catch {
    // The Cell may be removed between the listing and the read.
    return [];
  }
};

export const timelineReader = (
  fs: FsPort,
  root: string,
  filter: TimelineFilter,
): (() => Promise<TimelineEntry[]>) => {
  let seen = new Set<string>();
  return async () => {
    const cellsDir = join(root, CELLS_DIR);
    if (!(await fs.exists(cellsDir))) return [];
    const cells = (await fs.list(cellsDir)).filter(isCellId);
    const lines = (
      await Promise.all(
        cells
          .flatMap((cellId) => [crashPathOf(cellId), timelinePathOf(cellId)])
          .map((path) => linesOf(fs, join(root, path))),
      )
    ).flat();
    const fresh = lines.filter((line) => !seen.has(line));
    const entries = fresh
      .map(parseTimelineLine)
      .filter((entry) => entry !== null);
    // A line still being written does not parse yet, so it is not remembered.
    seen = new Set(lines.filter((line) => parseTimelineLine(line) !== null));
    return entries
      .filter((entry) => matchesFilter(entry, filter))
      .sort((a, b) => a.at.localeCompare(b.at));
  };
};
