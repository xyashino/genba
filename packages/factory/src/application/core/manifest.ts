import { parseRepoManifest } from '@repo/line/manifest';
import type { RepoManifest } from '@repo/line/manifest';
import { MANIFEST_PATH } from '@repo/line/runtime-paths';
import { InvalidOrderGraph } from './error-handling.ts';

export const createManifestLoader =
  (readRepo: (path: string) => string | undefined) => (): RepoManifest => {
    const source = readRepo(MANIFEST_PATH);
    if (source === undefined) {
      throw new InvalidOrderGraph(`missing ${MANIFEST_PATH}`);
    }
    try {
      return parseRepoManifest(JSON.parse(source));
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new InvalidOrderGraph(`invalid ${MANIFEST_PATH}: ${reason}`);
    }
  };
