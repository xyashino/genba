import { join } from 'node:path';
import { migrateManifestConfig, parseRepoManifest } from '@repo/line/manifest';
import { MANIFEST_PATH } from '@repo/line/runtime-paths';
import { EXIT } from '../../domain/exit-codes.ts';
import type { CliDeps } from '../context.ts';
import { CliError, repoRootOf } from '../context.ts';

export type ConfigMigrateResult = {
  path: string;
  fromVersion: number;
  toVersion: number;
  changed: boolean;
  dryRun: boolean;
};

const formatResult = (result: ConfigMigrateResult): string => {
  if (!result.changed) {
    return `${result.path} already at configVersion ${result.toVersion}`;
  }
  const verb = result.dryRun ? 'would migrate' : 'migrated';
  return `${verb} ${result.path} from configVersion ${result.fromVersion} to ${result.toVersion}`;
};

export const runConfigMigrate = async (
  deps: CliDeps,
  { dryRun, json }: { dryRun: boolean; json: boolean },
): Promise<number> => {
  const root = await repoRootOf(deps);
  const configPath = join(root, MANIFEST_PATH);
  if (!(await deps.fs.exists(configPath))) {
    throw new CliError(`${MANIFEST_PATH} is missing: run \`genba init\``);
  }
  let raw: unknown;
  try {
    raw = JSON.parse(await deps.fs.readText(configPath));
  } catch (error) {
    throw new CliError(
      `${MANIFEST_PATH} is invalid JSON: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  let migrated;
  try {
    migrated = migrateManifestConfig(raw);
    parseRepoManifest(migrated.config, { cliVersion: deps.version });
  } catch (error) {
    throw new CliError(
      `${MANIFEST_PATH} is invalid: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (migrated.changed && !dryRun) {
    await deps.fs.writeText(
      configPath,
      `${JSON.stringify(migrated.config, null, 2)}\n`,
    );
  }
  const result: ConfigMigrateResult = {
    path: MANIFEST_PATH,
    fromVersion: migrated.fromVersion,
    toVersion: migrated.toVersion,
    changed: migrated.changed,
    dryRun,
  };
  deps.out(json ? JSON.stringify(result, null, 2) : formatResult(result));
  return EXIT.ok;
};
