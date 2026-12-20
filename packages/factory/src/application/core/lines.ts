import { parseLine } from '@repo/line/line';
import type { AgentDefinition, LineDefinition } from '@repo/line/line';
import { operatorsOf, parseRepoManifest } from '@repo/line/manifest';
import {
  MANIFEST_PATH,
  isAssetName,
  linePathOf,
} from '@repo/line/runtime-paths';
import { InvalidOrderGraph } from './error-handling.ts';

const invalid = (message: string): InvalidOrderGraph =>
  new InvalidOrderGraph(message);

const repoOperatorsOf = (
  readRepo: (path: string) => string | undefined,
): Record<string, AgentDefinition> => {
  const raw = readRepo(MANIFEST_PATH);
  if (raw === undefined) return {};
  try {
    return operatorsOf(parseRepoManifest(JSON.parse(raw)));
  } catch {
    return {};
  }
};

export const createLineLoader =
  (readRepo: (path: string) => string | undefined) =>
  (name: string): LineDefinition => {
    if (!isAssetName(name)) throw invalid(`invalid line name "${name}"`);
    const source = readRepo(linePathOf(name));
    if (source === undefined) {
      throw invalid(`unknown line "${name}": add ${linePathOf(name)}`);
    }
    try {
      return parseLine(source, repoOperatorsOf(readRepo));
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw invalid(`invalid line "${name}": ${reason}`);
    }
  };
