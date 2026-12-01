import { basename, join, relative } from 'node:path';
import type { FsPort } from '@repo/host/ports/fs.port';
import {
  brokenMemoryLinks,
  parseDecisionLedger,
  parseMemoryPage,
  supersedesOf,
} from '@repo/line/memory';
import type { DecisionRecord } from '@repo/line/memory';
import {
  DATA_DIR,
  DECISIONS_DIR,
  DECISION_LEDGER_FILE,
  KNOWLEDGE_DIR,
  NOTES_DIR,
  isEscapingPath,
  toPosixPath,
} from '@repo/line/runtime-paths';

const SOURCED_DIRS = [KNOWLEDGE_DIR, NOTES_DIR];

type MemoryFs = Pick<FsPort, 'filesAt' | 'readText'>;

export type DecisionSync = {
  names: string[];
  records: DecisionRecord[];
  invalid: string[];
  /** replaced decision to the one that replaced it */
  replacedBy: Map<string, string>;
};

const decisionPathOf = (name: string): string => `${DECISIONS_DIR}/${name}.md`;

const isSourced = (memoryDir: string, path: string): boolean =>
  SOURCED_DIRS.some((dir) => path.startsWith(`${memoryDir}/${dir}/`));

const isRepoFile = async (
  fs: MemoryFs,
  root: string,
  source: string,
): Promise<boolean> => {
  if (isEscapingPath(source) || source.startsWith(`${DATA_DIR}/`)) {
    return false;
  }
  const path = join(root, source);
  const found = await fs.filesAt(path);
  return found.length === 1 && found[0] === path;
};

const pageProblemsOf = async (
  fs: MemoryFs,
  root: string,
  memoryDir: string,
  path: string,
  markdown: string,
): Promise<string[]> => {
  if (path === `${memoryDir}/${DECISION_LEDGER_FILE}`) return [];
  const { title, summary, sources } = parseMemoryPage(path, markdown);
  const needsSources = isSourced(memoryDir, path);
  const missing = [
    ...(title ? [] : ['title']),
    ...(summary ? [] : ['summary']),
    ...(needsSources && sources.length === 0 ? ['sources'] : []),
  ];
  const problems = missing.map((key) => `missing "${key}" in ${path}`);
  for (const source of sources) {
    if (!(await isRepoFile(fs, root, source))) {
      problems.push(`source "${source}" in ${path} is not a file in the repo`);
    }
  }
  return problems;
};

const ledgerProblemsOf = (
  ledgerPath: string,
  { names, records, invalid }: DecisionSync,
  citedSources: ReadonlySet<string>,
): string[] => {
  const known = new Set(names);
  const seen = new Set<string>();
  const problems = invalid.map(
    (line) => `invalid decision record "${line}" in ${ledgerPath}`,
  );
  for (const record of records) {
    const { decision } = record;
    const referenced =
      record.status === 'superseded' ? [decision, record.by] : [decision];
    problems.push(
      ...referenced
        .filter((name) => !known.has(name))
        .map((name) => `unknown decision "${name}" in ${ledgerPath}`),
    );
    if (seen.has(decision)) {
      problems.push(
        `decision "${decision}" is recorded twice in ${ledgerPath}`,
      );
    }
    seen.add(decision);
    if (
      record.status === 'cited' &&
      !citedSources.has(decisionPathOf(decision))
    ) {
      problems.push(
        `decision "${decision}" is recorded as cited, but no page cites it`,
      );
    }
  }
  return problems;
};

/** Every decision, what memory recorded about it, and which ones were replaced. */
export const decisionSyncOf = async (
  fs: MemoryFs,
  root: string,
  memoryDir: string,
): Promise<DecisionSync> => {
  const files = (await fs.filesAt(join(root, DECISIONS_DIR))).filter((file) =>
    file.endsWith('.md'),
  );
  const names = files.map((file) => basename(file, '.md'));
  const [ledger] = await fs.filesAt(
    join(root, memoryDir, DECISION_LEDGER_FILE),
  );
  const { records, invalid } = parseDecisionLedger(
    ledger === undefined ? '' : await fs.readText(ledger),
  );
  const replacedBy = new Map<string, string>();
  for (const [index, file] of files.entries()) {
    const replaced = supersedesOf(await fs.readText(file));
    if (replaced !== undefined) replacedBy.set(replaced, names[index]!);
  }
  // The ledger covers replacements that the newer entry did not declare.
  for (const record of records) {
    if (record.status === 'superseded') {
      replacedBy.set(record.decision, record.by);
    }
  }
  return { names, records, invalid, replacedBy };
};

export const pendingDecisionsOf = ({
  names,
  records,
}: DecisionSync): string[] => {
  const recorded = new Set(records.map((record) => record.decision));
  return names.filter((name) => !recorded.has(name));
};

/** Broken links, bad frontmatter or sources, and decision records that do not hold. */
export const memoryProblemsOf = async (
  fs: MemoryFs,
  root: string,
  memoryDir: string,
): Promise<string[]> => {
  const files = await fs.filesAt(join(root, memoryDir));
  const paths = files.map((file) => toPosixPath(relative(root, file)));
  const known = new Set(paths);
  const decisions = await decisionSyncOf(fs, root, memoryDir);
  const replaced = new Map(
    [...decisions.replacedBy].map(([old, next]) => [
      decisionPathOf(old),
      decisionPathOf(next),
    ]),
  );
  const cited = new Set<string>();
  const problems: string[] = [];
  for (const [index, path] of paths.entries()) {
    if (!path.endsWith('.md')) continue;
    const markdown = await fs.readText(files[index]!);
    problems.push(
      ...brokenMemoryLinks(path, markdown, memoryDir, known).map(
        (target) => `broken memory link "${target}" in ${path}`,
      ),
      ...(await pageProblemsOf(fs, root, memoryDir, path, markdown)),
    );
    // Session summaries are history, so they may cite a replaced decision.
    if (!isSourced(memoryDir, path)) continue;
    for (const source of parseMemoryPage(path, markdown).sources) {
      cited.add(source);
      const next = replaced.get(source);
      if (next !== undefined) {
        problems.push(`source "${source}" in ${path} is superseded by ${next}`);
      }
    }
  }
  return [
    ...problems,
    ...ledgerProblemsOf(
      `${memoryDir}/${DECISION_LEDGER_FILE}`,
      decisions,
      cited,
    ),
  ];
};
