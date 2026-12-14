import { basename, join, relative } from 'node:path';
import type { FsPort } from '@repo/host/ports/fs.port';
import { brokenMemoryLinks, parseMemoryPage } from '@repo/line/memory';
import type { MemoryPage } from '@repo/line/memory';
import {
  DATA_DIR,
  KNOWLEDGE_DIR,
  NOTES_DIR,
  decisionsDirOf,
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
  const { title, summary, why, sources } = parseMemoryPage(path, markdown);
  const needsSources = SOURCED_DIRS.some((dir) =>
    path.startsWith(`${memoryDir}/${dir}/`),
  );
  const required = path.startsWith(`${decisionsDirOf(memoryDir)}/`)
    ? { summary, why }
    : {
        title,
        summary,
        ...(needsSources ? { sources: sources.length > 0 } : {}),
      };
  const missing = Object.entries(required)
    .filter(([, value]) => !value)
    .map(([key]) => key);
  const problems = missing.map((key) => `missing "${key}" in ${path}`);
  if (needsSources) {
    for (const source of sources) {
      if (!(await isRepoFile(fs, root, source))) {
        problems.push(
          `source "${source}" in ${path} is not a file in the repo`,
        );
      }
    }
  }
  return problems;
};

// A decision is replaced when a newer one names it in `supersedes`.
const replacementProblemsOf = (
  memoryDir: string,
  pages: readonly MemoryPage[],
): string[] => {
  const decisionsDir = `${decisionsDirOf(memoryDir)}/`;
  const decisions = pages.filter(({ path }) => path.startsWith(decisionsDir));
  const known = new Set(decisions.map(({ path }) => path));
  const replacedBy = new Map<string, string>();
  const problems: string[] = [];
  for (const { path, supersedes } of decisions) {
    if (supersedes === undefined) continue;
    const replaced = `${decisionsDir}${basename(supersedes, '.md')}.md`;
    if (known.has(replaced)) replacedBy.set(replaced, path);
    else problems.push(`unknown "supersedes" ${supersedes} in ${path}`);
  }
  for (const { path, sources } of pages) {
    // Sessions and decisions are history, so they may point at replaced ones.
    if (!SOURCED_DIRS.some((dir) => path.startsWith(`${memoryDir}/${dir}/`))) {
      continue;
    }
    for (const source of sources) {
      const next = replacedBy.get(source);
      if (next !== undefined) {
        problems.push(`source "${source}" is superseded by ${next} in ${path}`);
      }
    }
  }
  return problems;
};

/** Broken links, missing frontmatter, sources that are no repo file or were replaced. */
export const memoryProblemsOf = async (
  fs: MemoryFs,
  root: string,
  memoryDir: string,
): Promise<string[]> => {
  const files = await fs.filesAt(join(root, memoryDir));
  const paths = files.map((file) => toPosixPath(relative(root, file)));
  const known = new Set(paths);
  const problems: string[] = [];
  const pages: MemoryPage[] = [];
  for (const [index, path] of paths.entries()) {
    if (!path.endsWith('.md')) continue;
    const markdown = await fs.readText(files[index]!);
    pages.push(parseMemoryPage(path, markdown));
    problems.push(
      ...brokenMemoryLinks(path, markdown, memoryDir, known).map(
        (target) => `broken memory link "${target}" in ${path}`,
      ),
      ...(await pageProblemsOf(fs, root, memoryDir, path, markdown)),
    );
  }
  return [...problems, ...replacementProblemsOf(memoryDir, pages)];
};
