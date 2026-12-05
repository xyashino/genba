export const TITLE_LIMIT = 255;

const START = '<!-- forge:start -->';
const END = '<!-- forge:end -->';
const TITLE_RECORD = /<!-- forge:title: (\S*) -->/;
const MARKERS_WARNING =
  'managed markers are missing or broken: left the body unchanged and did not publish managed text';
const SIZE_WARNING =
  'body is too large for the forge limit: left the body unchanged and did not publish managed text';

type Human = { before: string; after: string } | 'broken';

export type ComposedBody = {
  /** null: keep the forge's body and send none */
  body: string | null;
  warnings: string[];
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

const humanOf = (existing: string | null): Human => {
  if (existing === null || existing.trim() === '') {
    return { before: '', after: '' };
  }
  const starts = indicesOf(existing, START);
  const ends = indicesOf(existing, END);
  if (starts.length !== 1 || ends.length !== 1 || starts[0]! >= ends[0]!) {
    return 'broken';
  }
  return {
    before: existing.slice(0, starts[0]!),
    after: existing.slice(ends[0]! + END.length),
  };
};

const compose = (before: string, after: string, managed: string): string =>
  `${before}${START}\n${managed}\n${END}${after}`;

// An HTML comment cannot hold `--`, so the title is percent-encoded with `-` escaped.
const titleRecordOf = (title: string): string =>
  `<!-- forge:title: ${encodeURIComponent(title).replaceAll('-', '%2D')} -->`;

const decodedTitleOf = (encoded: string): string | null => {
  try {
    return decodeURIComponent(encoded);
  } catch {
    return null;
  }
};

export const fitTitle = (title: string, limit = TITLE_LIMIT): string =>
  title.length <= limit
    ? title
    : `${title.slice(0, limit - 3).replace(/[\uD800-\uDBFF]$/, '')}...`;

// The title last set by the caller, kept inside the managed block so a later publish can tell a human edit apart.
export const recordedTitleOf = (body: string | null): string | null => {
  const start = body?.indexOf(START) ?? -1;
  const end = body?.indexOf(END) ?? -1;
  if (body === null || start === -1 || end < start) return null;
  const encoded = TITLE_RECORD.exec(body.slice(start, end))?.[1];
  return encoded === undefined ? null : decodedTitleOf(encoded);
};

export const composeBody = ({
  existing,
  body,
  title,
  limit,
}: {
  existing: string | null;
  body: string;
  /** the last title the caller chose, or null when it never chose this one */
  title: string | null;
  limit: number;
}): ComposedBody => {
  const human = humanOf(existing);
  if (human === 'broken') {
    return { body: null, warnings: [MARKERS_WARNING] };
  }
  const record = title === null ? '' : titleRecordOf(title);
  const managed = [record, body.trim()].filter((part) => part !== '');
  const composed = compose(human.before, human.after, managed.join('\n'));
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
