import type { RepoManifest } from '@repo/line/manifest';
import { EXIT } from '../../domain/exit-codes.ts';
import type { CliDeps } from '../context.ts';
import { manifestOf, repoRootOf } from '../context.ts';
import { findDaemon } from '../daemon-link.ts';
import {
  buildChecks,
  herdrCheck,
  lineChecks,
  memoryCheck,
  templateCheck,
} from '../services/doctor-probes.ts';
import type { DoctorCheck } from '../services/doctor-probes.ts';

const checksOf = async (
  deps: CliDeps,
  root: string,
): Promise<DoctorCheck[]> => {
  let manifest: RepoManifest;
  try {
    manifest = await manifestOf(deps, root);
  } catch (error) {
    return [
      {
        level: 'fail',
        name: 'config',
        detail: error instanceof Error ? error.message : String(error),
      },
    ];
  }
  const origin = await deps.git.remoteUrl(root);
  const hasIdentity = await deps.git.hasAuthorIdentity(root);
  const authenticated =
    origin !== null &&
    (await deps
      .forgeOf(manifest)
      .checkAuth(root)
      .catch(() => false));
  return [
    { level: 'ok', name: 'config', detail: manifest.project },
    {
      level: hasIdentity ? 'ok' : 'fail',
      name: 'git identity',
      detail: hasIdentity
        ? 'configured'
        : 'missing user.name or user.email (run git config --global user.name and user.email)',
    },
    {
      level: origin === null ? 'fail' : 'ok',
      name: 'origin remote',
      detail: origin === null ? 'missing' : 'present',
    },
    {
      level: authenticated ? 'ok' : 'fail',
      name: `${manifest.git.provider} login`,
      detail: authenticated ? 'authenticated' : 'not authenticated',
    },
    ...(await lineChecks(deps, root, manifest)),
    await memoryCheck(deps, root, manifest),
    ...(manifest.herdr ? [await herdrCheck(deps, root)] : []),
  ];
};

export const runDoctor = async (
  deps: CliDeps,
  { json }: { json: boolean },
): Promise<number> => {
  const root = await repoRootOf(deps);
  const checks = [
    ...(await checksOf(deps, root)),
    await templateCheck(deps, root),
    ...(await buildChecks(deps, root)),
  ];
  const link = await findDaemon(deps);
  checks.push({
    level: link?.health.crashLoop ? 'fail' : 'ok',
    name: 'daemon',
    detail:
      link === null
        ? 'not running'
        : `running with ${link.health.cells.length}/${link.health.desired} cells${link.health.crashLoop ? ' (crash loop)' : ''}`,
  });
  deps.out(
    json
      ? JSON.stringify(checks, null, 2)
      : checks
          .map(
            (check) =>
              `${check.level.padEnd(4)} ${check.name}: ${check.detail}`,
          )
          .join('\n'),
  );
  return checks.some((check) => check.level === 'fail')
    ? EXIT.refused
    : EXIT.ok;
};
