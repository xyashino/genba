import { join, relative } from 'node:path';
import type { FsPort } from '@repo/host/ports/fs.port';
import { brokenMemoryLinks, parseMemoryPage } from '@repo/line/memory';
import {
  DATA_DIR,
  DECISION_LEDGER_FILE,
  KNOWLEDGE_DIR,
  NOTES_DIR,
  isEscapingPath,
  toPosixPath,
} from '@repo/line/runtime-paths';

const SOURCED_DIRS = [KNOWLEDGE_DIR, NOTES_DIR];

type MemoryFs = Pick<FsPort, 'filesAt' | 'readText'>;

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
  const needsSources = SOURCED_DIRS.some((dir) =>
    path.startsWith(`${memoryDir}/${dir}/`),
  );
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

/** Broken links, missing frontmatter and sources that point at no repo file. */
export const memoryProblemsOf = async (
  fs: MemoryFs,
  root: string,
  memoryDir: string,
): Promise<string[]> => {
  const files = await fs.filesAt(join(root, memoryDir));
  const paths = files.map((file) => toPosixPath(relative(root, file)));
  const known = new Set(paths);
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
  }
  return problems;
};
