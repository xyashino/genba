import { posix } from 'node:path';
import { parse, stringify } from 'yaml';

const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/;
const FENCE_BLOCK = /```[\s\S]*?```/g;
const INLINE_CODE = /`[^`\n]+`/g;
const MD_LINK = /(?<!!)\[[^\]]*\]\(([^)\s]+)\)/g;
const EXTERNAL_SCHEME = /^[a-z][a-z0-9+.-]*:/i;
const SUMMARY_OUTCOMES = new Set<RunSummaryOutcome>(['delivered', 'escalated']);

export type MemoryPage = {
  path: string;
  title?: string;
  summary?: string;
  paths: readonly string[];
  sources: readonly string[];
  verifiedAt?: string;
  why?: string;
  supersedes?: string;
};

export type RunStationRecord = {
  stationId: string;
  status: string;
  attemptsUsed: number;
};

export type RunSummaryOutcome = 'delivered' | 'escalated';

export type RunSummary = {
  orderId: string;
  slug: string;
  title: string;
  line: string;
  outcome: RunSummaryOutcome;
  prNumber?: number;
  prUrl?: string;
  recordedAt: string;
  stations: readonly RunStationRecord[];
  notes: readonly string[];
};

const normalizePath = (value: string): string =>
  value.replaceAll('\\', '/').replace(/^\.\//, '');

const parseFrontmatter = (
  markdown: string,
  schema: 'core' | 'failsafe' = 'core',
): { data: Record<string, unknown>; body: string } | null => {
  const match = FRONTMATTER.exec(markdown);
  if (match === null) return null;
  let parsed: unknown;
  try {
    parsed = parse(match[1] ?? '', { schema });
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return null;
  }
  return { data: parsed as Record<string, unknown>, body: match[2] ?? '' };
};

const stringOf = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim().length > 0
    ? value.trim()
    : undefined;

const stringListOf = (value: unknown): string[] => {
  if (!Array.isArray(value)) return [];
  return value
    .map(stringOf)
    .filter((entry): entry is string => entry !== undefined);
};

const stripCode = (markdown: string): string =>
  markdown.replace(FENCE_BLOCK, '').replace(INLINE_CODE, '');

const pathTokensOf = (pattern: string): string =>
  pattern
    .replaceAll('\\', '/')
    .replace(/^\.\//, '')
    .replace(/\/?\*\*.*$/, '')
    .replace(/\/?\*.*$/, '')
    .replace(/\/+$/, '');

const matchesOrderText = (page: MemoryPage, normalizedOrder: string): boolean =>
  page.paths.some((pattern) => {
    const prefix = pathTokensOf(pattern).toLowerCase();
    return prefix.length > 0 && normalizedOrder.includes(prefix);
  });

const matchesChangedPath = (pattern: string, changedPath: string): boolean => {
  const prefix = pathTokensOf(pattern).toLowerCase();
  if (prefix.length === 0) return false;
  const candidate = normalizePath(changedPath).toLowerCase();
  return candidate === prefix || candidate.startsWith(`${prefix}/`);
};

export const parseMemoryPage = (path: string, markdown: string): MemoryPage => {
  const normalized = normalizePath(path);
  // Failsafe keeps every scalar as text: core YAML reads an all-digit short SHA as a number and drops leading zeros.
  const parsed = parseFrontmatter(markdown, 'failsafe');
  if (parsed === null) {
    return { path: normalized, paths: [], sources: [] };
  }
  const title = stringOf(parsed.data['title']);
  const summary = stringOf(parsed.data['summary']);
  const verifiedAt = stringOf(parsed.data['verifiedAt']);
  const why = stringOf(parsed.data['why']);
  const supersedes = stringOf(parsed.data['supersedes']);
  return {
    path: normalized,
    ...(title ? { title } : {}),
    ...(summary ? { summary } : {}),
    paths: stringListOf(parsed.data['paths']),
    sources: stringListOf(parsed.data['sources']),
    ...(verifiedAt ? { verifiedAt } : {}),
    ...(why ? { why } : {}),
    ...(supersedes ? { supersedes } : {}),
  };
};

export const rankMemoryPages = (
  pages: readonly MemoryPage[],
  orderText: string,
): MemoryPage[] => {
  const normalizedOrder = orderText.toLowerCase();
  const relevant: MemoryPage[] = [];
  const rest: MemoryPage[] = [];
  for (const page of pages) {
    if (matchesOrderText(page, normalizedOrder)) {
      relevant.push(page);
    } else {
      rest.push(page);
    }
  }
  const byPath = (a: MemoryPage, b: MemoryPage): number =>
    a.path.localeCompare(b.path);
  return [...relevant.sort(byPath), ...rest.sort(byPath)];
};

export const matchingMemoryPages = (
  pages: readonly MemoryPage[],
  changedPaths: readonly string[],
): MemoryPage[] =>
  pages
    .filter((page) =>
      page.paths.some((pattern) =>
        changedPaths.some((changed) => matchesChangedPath(pattern, changed)),
      ),
    )
    .sort((a, b) => a.path.localeCompare(b.path));

export const brokenMemoryLinks = (
  pagePath: string,
  markdown: string,
  memoryDir: string,
  knownPaths: ReadonlySet<string>,
): string[] => {
  const baseDir = posix.dirname(normalizePath(pagePath));
  const rootPrefix = `${normalizePath(memoryDir).replace(/\/+$/, '')}/`;
  const broken = new Set<string>();
  const cleaned = stripCode(markdown);
  for (const match of cleaned.matchAll(MD_LINK)) {
    const rawTarget = match[1] ?? '';
    if (rawTarget === '' || rawTarget.startsWith('#')) continue;
    if (EXTERNAL_SCHEME.test(rawTarget) || rawTarget.startsWith('/')) continue;
    const targetPath = rawTarget.split('#')[0]?.split('?')[0] ?? '';
    if (targetPath === '') continue;
    const resolved = posix.normalize(posix.join(baseDir, targetPath));
    if (!resolved.startsWith(rootPrefix)) continue;
    if (!knownPaths.has(resolved)) broken.add(rawTarget);
  }
  return [...broken].sort();
};

export const formatRunSummary = (
  summary: RunSummary,
  context: readonly { heading: string; text: string }[] = [],
): string => {
  const header: Record<string, unknown> = {
    orderId: summary.orderId,
    slug: summary.slug,
    title: summary.title,
    line: summary.line,
    outcome: summary.outcome,
    ...(summary.prNumber !== undefined ? { prNumber: summary.prNumber } : {}),
    ...(summary.prUrl !== undefined ? { prUrl: summary.prUrl } : {}),
    recordedAt: summary.recordedAt,
  };
  const stationLines = summary.stations.map(
    (s) => `- ${s.stationId}: ${s.status} (${s.attemptsUsed} attempts)`,
  );
  const noteLines = summary.notes
    .map((note) => note.trim())
    .filter(Boolean)
    .map((note) => `- ${note.replaceAll('\n', ' ')}`);
  const sections = [
    `---\n${stringify(header).trimEnd()}\n---`,
    `# ${summary.slug}: ${summary.title}`,
    // Quoted, so headings and lists inside cannot be read back as stations or notes.
    ...context
      .filter(({ text }) => text !== '')
      .map(
        ({ heading, text }) => `## ${heading}\n\n${text.replace(/^/gm, '> ')}`,
      ),
    ...(stationLines.length > 0
      ? [`## Stations\n\n${stationLines.join('\n')}`]
      : []),
    ...(noteLines.length > 0 ? [`## Notes\n\n${noteLines.join('\n')}`] : []),
  ];
  return `${sections.join('\n\n')}\n`;
};

export const parseRunSummary = (markdown: string): RunSummary | null => {
  const parsed = parseFrontmatter(markdown);
  if (parsed === null) return null;
  const orderId = stringOf(parsed.data['orderId']);
  const slug = stringOf(parsed.data['slug']);
  const title = stringOf(parsed.data['title']);
  const line = stringOf(parsed.data['line']);
  const outcome = stringOf(parsed.data['outcome']) as
    RunSummaryOutcome | undefined;
  const recordedAt = stringOf(parsed.data['recordedAt']);
  if (
    !orderId ||
    !slug ||
    !title ||
    !line ||
    !outcome ||
    !SUMMARY_OUTCOMES.has(outcome) ||
    !recordedAt
  ) {
    return null;
  }
  const rawPr = parsed.data['prNumber'];
  const prNumber =
    typeof rawPr === 'number' && Number.isInteger(rawPr) && rawPr > 0
      ? rawPr
      : undefined;
  const prUrl = stringOf(parsed.data['prUrl']);
  const stations: RunStationRecord[] = [];
  const notes: string[] = [];
  let section: 'stations' | 'notes' | null = null;
  for (const rawLine of parsed.body.split('\n')) {
    const trimmed = rawLine.trim();
    if (trimmed === '## Stations') {
      section = 'stations';
      continue;
    }
    if (trimmed === '## Notes') {
      section = 'notes';
      continue;
    }
    if (!trimmed.startsWith('- ')) continue;
    const item = trimmed.slice(2).trim();
    if (section === 'stations') {
      const match = /^([^:]+):\s*(\S+)\s*\((\d+)\s+attempts?\)$/.exec(item);
      if (match) {
        stations.push({
          stationId: match[1] ?? '',
          status: match[2] ?? '',
          attemptsUsed: Number(match[3]),
        });
      }
    } else if (section === 'notes' && item.length > 0) {
      notes.push(item);
    }
  }
  return {
    orderId,
    slug,
    title,
    line,
    outcome,
    ...(prNumber !== undefined ? { prNumber } : {}),
    ...(prUrl !== undefined ? { prUrl } : {}),
    recordedAt,
    stations,
    notes,
  };
};
