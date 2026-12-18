import type { MarkerConfig } from './types.ts';

export const TITLE_LIMIT = 255;

const DEFAULT_PREFIX = 'forge';
const DEFAULT_ISSUE_LABEL = 'issue';
const SIZE_WARNING =
  'body is too large for the forge limit: left the body unchanged and did not publish managed text';

type Human = { before: string; after: string } | 'broken';

export type ComposedBody = {
  /** null: keep the forge's body and send none */
  body: string | null;
  warnings: string[];
};

export type Markers = {
  start: string;
  end: string;
  titleRecord: RegExp;
  titleRecordOf: (title: string) => string;
  issueMarkerOf: (key: string) => string;
  markersWarning: string;
};

const sizeOf = (text: string): number => new TextEncoder().encode(text).length;

const indicesOf = (text: string, marker: string): number[] => {
  const found: number[] = [];
  for (let at = text.indexOf(marker); at !== -1;) {
    found.push(at);
    at = text.indexOf(marker, at + marker.length);
  }
  return found;
};

const humanOf = (existing: string | null, markers: Markers): Human => {
  if (existing === null || existing.trim() === '') {
    return { before: '', after: '' };
  }
  const starts = indicesOf(existing, markers.start);
  const ends = indicesOf(existing, markers.end);
  if (starts.length !== 1 || ends.length !== 1 || starts[0]! >= ends[0]!) {
    return 'broken';
  }
  return {
    before: existing.slice(0, starts[0]!),
    after: existing.slice(ends[0]! + markers.end.length),
  };
};

const compose = (
  before: string,
  after: string,
  managed: string,
  markers: Markers,
): string => `${before}${markers.start}\n${managed}\n${markers.end}${after}`;

const escapeRegex = (text: string): string =>
  text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const decodedTitleOf = (encoded: string): string | null => {
  try {
    return decodeURIComponent(encoded);
  } catch {
    return null;
  }
};

export const resolveMarkers = (config?: MarkerConfig): Markers => {
  const prefix = config?.prefix ?? DEFAULT_PREFIX;
  const issueLabel = config?.issueLabel ?? DEFAULT_ISSUE_LABEL;
  const warningPrefix = prefix === DEFAULT_PREFIX ? 'managed' : prefix;
  return {
    start: `<!-- ${prefix}:start -->`,
    end: `<!-- ${prefix}:end -->`,
    titleRecord: new RegExp(`<!-- ${escapeRegex(prefix)}:title: (\\S*) -->`),
    // An HTML comment cannot hold `--`, so the title is percent-encoded with `-` escaped.
    titleRecordOf: (title: string) =>
      `<!-- ${prefix}:title: ${encodeURIComponent(title).replaceAll('-', '%2D')} -->`,
    // Hidden in the issue body so a later upsert of the same key finds its issue.
    issueMarkerOf: (key: string) => `<!-- ${prefix}:${issueLabel}:${key} -->`,
    markersWarning: `${warningPrefix} markers are missing or broken: left the body unchanged and did not publish managed text`,
  };
};

export const fitTitle = (title: string, limit = TITLE_LIMIT): string =>
  title.length <= limit
    ? title
    : `${title.slice(0, limit - 3).replace(/[\uD800-\uDBFF]$/, '')}...`;

export const recordedTitleOf = (
  body: string | null,
  markers: Markers = resolveMarkers(),
): string | null => {
  const start = body?.indexOf(markers.start) ?? -1;
  const end = body?.indexOf(markers.end) ?? -1;
  if (body === null || start === -1 || end < start) return null;
  const encoded = markers.titleRecord.exec(body.slice(start, end))?.[1];
  return encoded === undefined ? null : decodedTitleOf(encoded);
};

export const composeBody = ({
  existing,
  body,
  title,
  limit,
  markers = resolveMarkers(),
}: {
  existing: string | null;
  body: string;
  /** the last title the caller chose, or null when it never chose this one */
  title: string | null;
  limit: number;
  markers?: Markers;
}): ComposedBody => {
  const human = humanOf(existing, markers);
  if (human === 'broken') {
    return { body: null, warnings: [markers.markersWarning] };
  }
  const record = title === null ? '' : markers.titleRecordOf(title);
  const managed = [record, body.trim()].filter((part) => part !== '');
  const composed = compose(
    human.before,
    human.after,
    managed.join('\n'),
    markers,
  );
  if (sizeOf(composed) > limit) {
    return { body: null, warnings: [SIZE_WARNING] };
  }
  return { body: composed, warnings: [] };
};

// A title the caller wrote gives way only while the person has not edited it since the caller set it.
// Without a record, a title matching `wipTitle` is taken as the caller's.
export const titleFor = ({
  existing,
  wanted,
  recorded,
  wipTitle,
  bare = (title: string) => title,
}: {
  existing: string | null;
  wanted: string;
  recorded: string | null;
  wipTitle?: RegExp;
  bare?: (title: string) => string;
}): { title: string; record: string | null } => {
  const chosen = { title: wanted, record: wanted };
  if (existing === null) return chosen;
  const current = bare(existing);
  if (current === wanted) return chosen;
  const isOurs =
    recorded === null
      ? (wipTitle?.test(current) ?? false)
      : bare(recorded) === current;
  return isOurs ? chosen : { title: current, record: recorded };
};
