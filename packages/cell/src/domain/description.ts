const START = '<!-- genba:start -->';
const END = '<!-- genba:end -->';
const SHORTENED = '_Shortened to fit the forge limit._';
const SHORTENED_MARGIN = 4;
export const TITLE_LIMIT = 255;
const MARKERS_WARNING =
  'genba markers are missing or broken: kept the description as it is and did not publish genba text';
const SIZE_WARNING =
  'description is too large for the forge limit: kept the description as it is and did not publish genba text';
// Quotes, list items and indentation may sit in front of a heading or fence.
const HEADING_LINE = /^([\s>*+\-\d.)]*)(#{1,6}(?=\s|$))/;
const FENCE_LINE = /^([\s>*+\-\d.)]*)(`{3,}|~{3,})/;
const UNDERLINE_LINE = /^([\s>]*)(=+|-+)\s*$/;
const HTML_TAG = /<(\/?(?:details|summary|h[1-6])\b|!--)/gi;
const TITLE_RECORD = /<!-- genba:title: (\S*) -->/;

export type Part = {
  text: string;
  /** lower ranks are cut first; a part without a rank is never cut */
  shrink?: number;
};

export type Section = Part & {
  /** rendered as `## heading`; empty when the section has none */
  heading: string;
  /** when set, the text sits in a collapsed block with this label */
  details?: string;
};

export type Layout<T extends Part> = (parts: readonly T[]) => string;

/** `full`: genba's text as laid out, before any cut. `fit`: the same text shortened to a byte budget. */
export type Body = { full: string; fit: (budget: number) => string };

/** `body` null: keep the forge's description and send none. */
export type Description = { body: string | null; warnings: string[] };

type Human = { before: string; after: string } | 'broken';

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

const markdownOf = ({ heading, text, details }: Section): string => {
  const body = text.trim();
  if (details !== undefined) {
    return `<details>\n<summary>${details}</summary>\n\n${body}\n\n</details>`;
  }
  return heading === '' ? body : `## ${heading}\n\n${body}`;
};

const blocksOf = (sections: readonly Section[]): string =>
  sections
    .filter((section) => section.text.trim() !== '')
    .map(markdownOf)
    .join('\n\n');

const cutToFit = <T extends Part>(
  parts: readonly T[],
  layout: Layout<T>,
  budget: number,
): T[] => {
  const result = [...parts];
  const shrinkable = result
    .flatMap((part, index) =>
      part.shrink === undefined || part.text.trim() === ''
        ? []
        : [{ index, rank: part.shrink }],
    )
    .sort((left, right) => left.rank - right.rank);
  for (const { index } of shrinkable) {
    const size = sizeOf(layout(result));
    if (size <= budget) break;
    const part = result[index]!;
    const kept = Math.max(
      0,
      part.text.length - (size - budget) - SHORTENED.length - SHORTENED_MARGIN,
    );
    const body = part.text.slice(0, kept).trimEnd();
    result[index] = {
      ...part,
      text: body === '' ? SHORTENED : `${body}\n\n${SHORTENED}`,
    };
  }
  return result;
};

const compose = (before: string, after: string, genba: string): string =>
  `${before}${START}\n${genba}\n${END}${after}`;

// An HTML comment cannot hold `--`, so the title is percent-encoded with `-` escaped and decoded back.
const encodedTitleOf = (title: string): string =>
  encodeURIComponent(title).replaceAll('-', '%2D');

const titleRecordOf = (title: string): string =>
  `<!-- genba:title: ${encodedTitleOf(title)} -->`;

const decodedTitleOf = (encoded: string): string | null => {
  try {
    return decodeURIComponent(encoded);
  } catch {
    return null;
  }
};

/** Makes inserted text (order, report, logs) unable to break the layout or the markers. */
export const insertable = (text: string): string =>
  text
    .replace(HTML_TAG, '&lt;$1')
    .split('\n')
    .map((line) =>
      line
        .replace(HEADING_LINE, '$1\\$2')
        .replace(FENCE_LINE, '$1\\$2')
        .replace(UNDERLINE_LINE, '$1\\$2'),
    )
    .join('\n');

/** The title genba last set, kept inside its block so a later publish can tell a human edit apart. */
export const recordedTitleOf = (body: string | null): string | null => {
  const start = body?.indexOf(START) ?? -1;
  const end = body?.indexOf(END) ?? -1;
  if (body === null || start === -1 || end < start) return null;
  const encoded = TITLE_RECORD.exec(body.slice(start, end))?.[1];
  return encoded === undefined ? null : decodedTitleOf(encoded);
};

export const bodyOf = <T extends Part>(
  parts: readonly T[],
  layout: Layout<T>,
): Body => ({
  full: layout(parts),
  fit: (budget) => layout(cutToFit(parts, layout, budget)),
});

export const blocksBody = (sections: readonly Section[]): Body =>
  bodyOf(sections, blocksOf);

export const composeDescription = ({
  existing,
  body,
  title,
  limit,
}: {
  existing: string | null;
  body: Body;
  /** the last title genba chose, or null when it never chose this one */
  title: string | null;
  limit: number;
}): Description => {
  const human = humanOf(existing);
  if (human === 'broken') {
    return { body: null, warnings: [MARKERS_WARNING] };
  }
  const { before, after } = human;
  const record = title === null ? '' : titleRecordOf(title);
  const budget = limit - sizeOf(compose(before, after, record)) - 1;
  if (budget <= 0) {
    return { body: null, warnings: [SIZE_WARNING] };
  }
  const blocks = body.fit(budget);
  if (sizeOf(blocks) > budget) {
    return { body: null, warnings: [SIZE_WARNING] };
  }
  return {
    body: compose(
      before,
      after,
      record === '' ? blocks : `${record}\n${blocks}`,
    ),
    warnings: [],
  };
};

/**
 * A title genba wrote gives way while the person has not edited it since genba set it. Without a record,
 * a title matching `genbaTitle` (the WIP prefix) is taken as genba's. A title a person wrote stays,
 * and `record` keeps naming genba's own title so that later publishes keep it too.
 */
export const titleFor = ({
  existing,
  wanted,
  recorded,
  genbaTitle,
  bare = (title: string) => title,
}: {
  existing: string | null;
  wanted: string;
  recorded: string | null;
  genbaTitle?: RegExp;
  bare?: (title: string) => string;
}): { title: string; record: string | null } => {
  const chosen = { title: wanted, record: wanted };
  if (existing === null) return chosen;
  const current = bare(existing);
  if (current === wanted) return chosen;
  const isGenbas =
    recorded === null
      ? (genbaTitle?.test(current) ?? false)
      : bare(recorded) === current;
  return isGenbas ? chosen : { title: current, record: recorded };
};

// Half a surrogate pair is not valid text, so the cut never ends on one.
export const fitTitle = (title: string, limit = TITLE_LIMIT): string =>
  title.length <= limit
    ? title
    : `${title.slice(0, limit - 3).replace(/[\uD800-\uDBFF]$/, '')}...`;
