import { basename, extname, join, resolve } from 'node:path';
import { parseOrderMarkdown } from '@repo/line/order';
import type { ParsedOrder } from '@repo/line/order';
import { ORDERS_DIR } from '@repo/line/runtime-paths';
import type { CliDeps } from '../context.ts';
import { CliError, manifestOf, repoRootOf } from '../context.ts';

const filesOf = async (deps: CliDeps, path: string): Promise<string[]> => {
  const full = resolve(deps.cwd, path);
  if (!(await deps.fs.exists(full))) {
    throw new CliError(`no such file or directory: ${path}`);
  }
  const files = await deps.fs.filesAt(full);
  // Single file path keeps its name; folder path filters to top-level *.md files.
  if (files.length === 1 && files[0] === full) return files;
  return (await deps.fs.list(full))
    .map((name) => join(full, name))
    .filter((entry) => extname(entry) === '.md' && files.includes(entry));
};

export const ordersFolderOf = async (deps: CliDeps): Promise<string> => {
  const folder = join(await repoRootOf(deps), ORDERS_DIR);
  if (!(await deps.fs.exists(folder))) {
    throw new CliError(`orders folder is missing or not a folder: ${folder}`);
  }
  try {
    await deps.fs.list(folder);
  } catch {
    throw new CliError(`orders folder is missing or not a folder: ${folder}`);
  }
  return folder;
};

export const readOrders = async (
  deps: CliDeps,
  paths: readonly string[],
): Promise<ParsedOrder[]> => {
  const manifest = await manifestOf(deps, await repoRootOf(deps));
  const files = (
    await Promise.all(paths.map((path) => filesOf(deps, path)))
  ).flat();
  if (files.length === 0) {
    throw new CliError(`no order files found in ${paths.join(', ')}`);
  }
  return Promise.all(
    files.map(async (file) => {
      try {
        return parseOrderMarkdown(
          basename(file, extname(file)),
          await deps.fs.readText(file),
          manifest.defaults.line,
        );
      } catch (error) {
        throw new CliError(
          `invalid order ${file}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }),
  );
};
