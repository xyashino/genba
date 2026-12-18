import type { FsPort } from '@repo/host/ports/fs.port';
import type { ProcessPort } from '@repo/host/ports/process.port';
import { detectForgeRemote } from './detect.ts';
import { createGhClient } from './gh.ts';
import { createGitClient } from './git.ts';
import { createGlabClient } from './glab.ts';
import type {
  ForgeClient,
  ForgeConfig,
  ForgeProvider,
  MarkerConfig,
  RemoteForgeClient,
} from './types.ts';
import { ForgeError } from './types.ts';

export type ForgeDeps = {
  process: ProcessPort;
  fs: FsPort;
  config?: ForgeConfig;
};

const remoteClientOf = (
  provider: ForgeProvider,
  process: ProcessPort,
  options: {
    host?: string;
    redact?: (text: string) => string;
    markers?: MarkerConfig;
  },
): RemoteForgeClient => {
  switch (provider) {
    case 'github':
      return createGhClient(process, options);
    case 'gitlab':
      return createGlabClient(process, options);
  }
};

export const createForge = ({
  process,
  fs,
  config = {},
}: ForgeDeps): ForgeClient => {
  const git = createGitClient(process, fs);
  const remoteAt = async (cwd: string): Promise<RemoteForgeClient> => {
    const url = await git.remoteUrl(cwd);
    const remote = url === null ? null : detectForgeRemote(url);
    const provider = config.provider ?? remote?.provider ?? null;
    if (provider === null) {
      throw new ForgeError(
        'cannot tell the forge from the origin remote: set provider',
      );
    }
    return remoteClientOf(provider, process, {
      host: config.host ?? remote?.host,
      redact: config.redact,
      markers: config.markers,
    });
  };
  return {
    ...git,
    publishPr: async (spec) => {
      await config.beforePublish?.(spec);
      return (await remoteAt(spec.cwd)).publishPr(spec);
    },
    upsertIssue: async (spec) => {
      await config.beforePublish?.(spec);
      return (await remoteAt(spec.cwd)).upsertIssue(spec);
    },
    getPrStatus: async (cwd, prNumber) =>
      (await remoteAt(cwd)).getPrStatus(cwd, prNumber),
    getPrInfo: async (cwd, prNumber) =>
      (await remoteAt(cwd)).getPrInfo(cwd, prNumber),
    getPrChecks: async (cwd, prNumber) =>
      (await remoteAt(cwd)).getPrChecks(cwd, prNumber),
    checkAuth: async (cwd) => (await remoteAt(cwd)).checkAuth(cwd),
  };
};
