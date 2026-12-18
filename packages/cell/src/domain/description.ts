const SHORTENED = '_Shortened to fit the forge limit._';
const SHORTENED_MARGIN = 4;
// Quotes, list items and indentation may sit in front of a heading or fence.
const HEADING_LINE = /^([\s>*+\-\d.)]*)(#{1,6}(?=\s|$))/;
const FENCE_LINE = /^([\s>*+\-\d.)]*)(`{3,}|~{3,})/;
const UNDERLINE_LINE = /^([\s>]*)(=+|-+)\s*$/;
const HTML_TAG = /<(\/?(?:details|summary|h[1-6])\b|!--)/gi;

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

const sizeOf = (text: string): number => new TextEncoder().encode(text).length;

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

export const bodyOf = <T extends Part>(
  parts: readonly T[],
  layout: Layout<T>,
): Body => ({
  full: layout(parts),
  fit: (budget) => layout(cutToFit(parts, layout, budget)),
});

export const blocksBody = (sections: readonly Section[]): Body =>
  bodyOf(sections, blocksOf);
