import type { Part } from './description.ts';

export const PLACEHOLDERS = [
  'summary',
  'changes',
  'decision',
  'verification',
  'audit_output',
  'work_order',
  'builder_report',
  'stations',
  'agent_runs',
] as const;

export const TEMPLATE_LIMIT = 16_384;

export const DEFAULT_PR_TEMPLATE = `## Summary

{{summary}}

## Changes

{{changes}}

## Decision

{{decision}}

## Verification

{{verification}}

<details>
<summary>Audit output</summary>

{{audit_output}}

</details>

<details>
<summary>Work order</summary>

{{work_order}}

</details>

<details>
<summary>Builder report</summary>

{{builder_report}}

</details>

<details>
<summary>Stations</summary>

{{stations}}

</details>

<details>
<summary>Agent runs</summary>

{{agent_runs}}

</details>
`;

const COLLAPSED_LABELS: readonly string[] = [
  'Audit output',
  'Work order',
  'Builder report',
  'Stations',
  'Agent runs',
];
const VERIFICATION = 'verification';
const VERIFICATION_TITLE = 'Verification';
const VERIFICATION_LABEL = /verification/i;
const ANY_LEVEL = 6;
const DETAILS_OPEN = '<details>';
const DETAILS_CLOSE = '</details>';
const SUMMARY_LINE = /^<summary>(.*)<\/summary>$/;
const PLACEHOLDER_LINE = /^\{\{([^{}\n]*)\}\}$/;
const PLACEHOLDER_TOKEN = /\{\{([^{}\n]*)\}\}/g;
const STRAY_BRACES = /\{\{|\}\}/;
const MALFORMED_PLACEHOLDER =
  'malformed placeholder, write {{name}} with a name from .genba/memory/knowledge/forge-delivery-and-safety.md';
const COMMENT = /<!--[\s\S]*?-->/g;
const COMMENT_OPEN = '<!--';
const NON_NEWLINE = /[^\n]/g;
const LINE_ENDING = /\r\n?/g;
const EXTRA_BLANK_LINES = /\n{3,}/g;
const FENCE = /^ {0,3}(?:`{3,}|~{3,})/;
const ATX_HEADING = /^ {0,3}(#{1,6})(?:[ \t]+(.*))?$/;
const ATX_CLOSING = /(?:^|\s+)#+$/;
const THEMATIC_BREAK = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const SETEXT_UNDERLINE = /^ {0,3}(?:=+|-{1,2})[ \t]*$/;
const MARKERS_ONLY = /^(?:(?:[-*+]|\d+[.)]|>|\[[ xX]\])\s*)+$/;

export type Placeholder = (typeof PLACEHOLDERS)[number];

export type Field = Part & { name: Placeholder };

type Item =
  | { kind: 'blank'; line: number; raw: string }
  | { kind: 'rule'; line: number; raw: string }
  | { kind: 'text'; line: number; raw: string }
  | { kind: 'heading'; line: number; raw: string; level: number; text: string }
  | { kind: 'placeholder'; line: number; raw: string; name: Placeholder }
  | { kind: 'collapsed'; line: number; raw: string; name: Placeholder };

type Problem = { line: number; message: string };

type Parsed = { items: Item[]; problems: Problem[]; names: Placeholder[] };

const isPlaceholder = (name: string): name is Placeholder =>
  (PLACEHOLDERS as readonly string[]).includes(name);

const isBlank = (text: string): boolean => text.trim() === '';

const sizeOf = (text: string): number => new TextEncoder().encode(text).length;

const normalizedOf = (text: string): string => text.replace(LINE_ENDING, '\n');

const lineNumberAt = (text: string, index: number): number =>
  text.slice(0, index).split('\n').length;

const trimmedAt = (lines: readonly string[], index: number): string =>
  (lines[index] ?? '').trim();

// Comments go before the line grammar applies; newlines stay so line numbers match the file.
const withoutComments = (
  text: string,
): { text: string; problems: Problem[] } => {
  const stripped = text.replace(COMMENT, (comment) =>
    comment.replace(NON_NEWLINE, ''),
  );
  const open = stripped.indexOf(COMMENT_OPEN);
  if (open === -1) return { text: stripped, problems: [] };
  return {
    text:
      stripped.slice(0, open) + stripped.slice(open).replace(NON_NEWLINE, ''),
    problems: [
      {
        line: lineNumberAt(stripped, open),
        message: 'unclosed HTML comment',
      },
    ],
  };
};

const namesIn = (lines: readonly string[]): Placeholder[] =>
  lines.flatMap((line) =>
    [...line.matchAll(PLACEHOLDER_TOKEN)]
      .map((match) => match[1] ?? '')
      .filter(isPlaceholder),
  );

const invalidPlaceholderMessagesOf = (text: string): string[] => {
  const unknown = [...text.matchAll(PLACEHOLDER_TOKEN)]
    .filter(([, name = '']) => !isPlaceholder(name))
    .map(([token]) => `unknown placeholder ${token}`);
  return STRAY_BRACES.test(text.replace(PLACEHOLDER_TOKEN, ''))
    ? [...unknown, MALFORMED_PLACEHOLDER]
    : unknown;
};

const placeholderMessagesOf = (text: string): string[] => {
  const misplaced = [...text.matchAll(PLACEHOLDER_TOKEN)]
    .filter(([, name = '']) => isPlaceholder(name))
    .map(([token]) => `placeholder ${token} must stand alone on its line`);
  return [...invalidPlaceholderMessagesOf(text), ...misplaced];
};

const nextContentAt = (lines: readonly string[], from: number): number => {
  for (let index = from; index < lines.length; index += 1) {
    if (!isBlank(lines[index] ?? '')) return index;
  }
  return -1;
};

// A collapsed block is exactly: <details>, <summary> with a built-in label, one placeholder other than verification, </details>. Blank lines may sit between.
const collapsedAt = (
  lines: readonly string[],
  open: number,
): { item: Item; next: number } | null => {
  const summary = nextContentAt(lines, open + 1);
  const body = summary === -1 ? -1 : nextContentAt(lines, summary + 1);
  const close = body === -1 ? -1 : nextContentAt(lines, body + 1);
  if (close === -1) return null;
  const label = SUMMARY_LINE.exec(trimmedAt(lines, summary))?.[1] ?? '';
  const name = PLACEHOLDER_LINE.exec(trimmedAt(lines, body))?.[1] ?? '';
  if (
    !COLLAPSED_LABELS.includes(label) ||
    name === VERIFICATION ||
    !isPlaceholder(name) ||
    trimmedAt(lines, close) !== DETAILS_CLOSE
  ) {
    return null;
  }
  return {
    item: {
      kind: 'collapsed',
      line: open + 1,
      raw: lines.slice(open, close + 1).join('\n'),
      name,
    },
    next: close + 1,
  };
};

// The refused block's own problem is reported once; each bad placeholder inside it is named on its line, then the lines up to the close are skipped.
const skipBlockAt = (
  lines: readonly string[],
  open: number,
  problems: Problem[],
): number => {
  const close = lines.findIndex(
    (line, index) => index > open && line.trim() === DETAILS_CLOSE,
  );
  const end = close === -1 ? open + 1 : close + 1;
  lines.slice(open, end).forEach((line, offset) => {
    for (const message of invalidPlaceholderMessagesOf(line)) {
      problems.push({ line: open + offset + 1, message });
    }
  });
  return end;
};

const classify = (
  lines: readonly string[],
  index: number,
  problems: Problem[],
): Item | null => {
  const raw = lines[index] ?? '';
  const trimmed = raw.trim();
  const line = index + 1;
  const base = { line, raw };
  const reject = (message: string): null => {
    problems.push({ line, message });
    return null;
  };
  if (trimmed === '') return { kind: 'blank', ...base };
  const alone = PLACEHOLDER_LINE.exec(trimmed)?.[1];
  if (alone !== undefined) {
    return isPlaceholder(alone)
      ? { kind: 'placeholder', name: alone, ...base }
      : reject(`unknown placeholder {{${alone}}}`);
  }
  if (STRAY_BRACES.test(trimmed)) {
    for (const message of placeholderMessagesOf(trimmed)) {
      problems.push({ line, message });
    }
    return null;
  }
  if (trimmed.includes('<')) {
    return reject(`raw HTML is not allowed: ${trimmed}`);
  }
  if (FENCE.test(raw)) return reject('code fences are not allowed');
  const atx = ATX_HEADING.exec(raw);
  if (atx !== null) {
    const text = (atx[2] ?? '').replace(ATX_CLOSING, '').trim();
    return text === ''
      ? reject('a heading needs text')
      : { kind: 'heading', level: (atx[1] ?? '').length, text, ...base };
  }
  if (THEMATIC_BREAK.test(raw)) {
    return index === 0 || isBlank(lines[index - 1] ?? '')
      ? { kind: 'rule', ...base }
      : reject(`a thematic break needs a blank line before it: ${trimmed}`);
  }
  if (SETEXT_UNDERLINE.test(raw)) {
    return reject(`a setext underline is not allowed: ${trimmed}`);
  }
  if (MARKERS_ONLY.test(trimmed)) {
    return reject(
      `a line of list, quote or task markers only is not allowed: ${trimmed}`,
    );
  }
  return { kind: 'text', ...base };
};

const parse = (template: string): Parsed => {
  const stripped = withoutComments(template);
  const lines = stripped.text.split('\n');
  const problems = [...stripped.problems];
  const items: Item[] = [];
  let index = 0;
  while (index < lines.length) {
    if (trimmedAt(lines, index) !== DETAILS_OPEN) {
      const item = classify(lines, index, problems);
      if (item !== null) items.push(item);
      index += 1;
      continue;
    }
    const block = collapsedAt(lines, index);
    if (block === null) {
      problems.push({
        line: index + 1,
        message: `collapsed block must be ${DETAILS_OPEN}, <summary>LABEL</summary> with LABEL one of ${COLLAPSED_LABELS.join(', ')}, one placeholder other than {{verification}}, ${DETAILS_CLOSE}`,
      });
      index = skipBlockAt(lines, index, problems);
    } else {
      items.push(block.item);
      index = block.next;
    }
  }
  return { items, problems, names: namesIn(lines) };
};

// A section runs to the next heading of the same or a higher level, subsections included.
const sectionEndOf = (
  items: readonly Item[],
  from: number,
  level: number,
): number => {
  for (let index = from; index < items.length; index += 1) {
    const item = items[index];
    if (item?.kind === 'heading' && item.level <= level) return index;
  }
  return items.length;
};

const holdsVerification = (
  items: readonly Item[],
  from: number,
  to: number,
): boolean =>
  items
    .slice(from, to)
    .some((item) => item.kind === 'placeholder' && item.name === VERIFICATION);

const verificationProblemsOf = (items: readonly Item[]): Problem[] => {
  const covered = new Set<number>();
  const cover = (from: number, to: number): void => {
    for (let index = from; index < to; index += 1) covered.add(index);
  };
  let holder = -1;
  let holderLevel = ANY_LEVEL;
  items.forEach((item, index) => {
    if (item.kind === 'heading') {
      holder = index;
      holderLevel = item.level;
      if (VERIFICATION_LABEL.test(item.text)) {
        cover(index + 1, sectionEndOf(items, index + 1, item.level));
      }
    }
    if (item.kind === 'placeholder' && item.name === VERIFICATION) {
      cover(holder + 1, sectionEndOf(items, holder + 1, holderLevel));
    }
  });
  const problems: Problem[] = [];
  items.forEach((item, index) => {
    if (item.kind === 'heading' && VERIFICATION_LABEL.test(item.text)) {
      if (item.text !== VERIFICATION_TITLE) {
        problems.push({
          line: item.line,
          message: `verification heading must be exactly "${VERIFICATION_TITLE}", found "${item.text}"`,
        });
      }
      if (
        !holdsVerification(
          items,
          index + 1,
          sectionEndOf(items, index + 1, item.level),
        )
      ) {
        problems.push({
          line: item.line,
          message: `verification heading must hold {{${VERIFICATION}}}`,
        });
      }
    }
    if (!covered.has(index)) return;
    if (item.kind === 'placeholder' && item.name !== VERIFICATION) {
      problems.push({
        line: item.line,
        message: `verification section holds placeholder {{${item.name}}}, only {{${VERIFICATION}}} may stand bare there; put others in a built-in collapsed block`,
      });
    }
    if (item.kind === 'text') {
      problems.push({
        line: item.line,
        message: `verification section holds template text "${item.raw.trim()}", only placeholders, rules, blank lines and built-in collapsed blocks are allowed`,
      });
    }
    if (item.kind === 'heading') {
      problems.push({
        line: item.line,
        message: `verification section holds a heading "${item.text}"`,
      });
    }
  });
  return problems;
};

const renderedOf = (
  item: Item,
  values: Partial<Record<Placeholder, string>>,
): string => {
  if (item.kind === 'placeholder') return values[item.name] ?? '';
  if (item.kind === 'collapsed') {
    return item.raw
      .replace(EXTRA_BLANK_LINES, '\n\n')
      .replace(`{{${item.name}}}`, () => values[item.name] ?? '');
  }
  return item.raw;
};

export const renderPrTemplate = (
  template: string,
  values: Partial<Record<Placeholder, string>>,
): string => {
  const { items, names } = parse(normalizedOf(template));
  const removed = items.map(
    (item) =>
      (item.kind === 'placeholder' || item.kind === 'collapsed') &&
      isBlank(values[item.name] ?? ''),
  );
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index];
    if (item?.kind !== 'heading') continue;
    const end = sectionEndOf(items, index + 1, item.level);
    let held = false;
    let empty = true;
    for (let at = index + 1; at < end; at += 1) {
      const member = items[at];
      if (member?.kind === 'placeholder' || member?.kind === 'collapsed') {
        held = true;
      }
      if (!(
        removed[at] ||
        member?.kind === 'blank' ||
        member?.kind === 'rule'
      )) {
        empty = false;
      }
    }
    if (held && empty) removed[index] = true;
  }
  const kept = items.filter((_, index) => !removed[index]);
  const body = kept
    .filter(
      (item, index) =>
        !(item.kind === 'blank' && kept[index - 1]?.kind === 'blank'),
    )
    .map((item) => renderedOf(item, values))
    .join('\n')
    .trim();
  const verification = (values.verification ?? '').trim();
  const appended =
    names.includes(VERIFICATION) || verification === ''
      ? []
      : [`## ${VERIFICATION_TITLE}\n\n${verification}`];
  return [body, ...appended].filter((part) => part !== '').join('\n\n');
};

export const templateLayout =
  (template: string) =>
  (fields: readonly Field[]): string =>
    renderPrTemplate(
      template,
      Object.fromEntries(fields.map(({ name, text }) => [name, text])),
    );

export const templateProblemsOf = (raw: string): string[] => {
  const template = normalizedOf(raw);
  if (sizeOf(template) > TEMPLATE_LIMIT) {
    return [`template is larger than ${TEMPLATE_LIMIT} bytes`];
  }
  if (isBlank(template)) return ['template is empty'];
  const { items, problems, names } = parse(template);
  const counts = new Map<Placeholder, number>();
  for (const name of names) counts.set(name, (counts.get(name) ?? 0) + 1);
  const lineProblems = [...problems, ...verificationProblemsOf(items)].sort(
    (a, b) => a.line - b.line,
  );
  return [
    ...lineProblems.map(({ line, message }) => `line ${line}: ${message}`),
    ...[...counts]
      .filter(([, count]) => count > 1)
      .map(
        ([name, count]) =>
          `placeholder {{${name}}} appears ${count} times, at most once allowed`,
      ),
  ];
};
