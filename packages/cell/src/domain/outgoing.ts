import { findSecrets, findSecretsInLines } from '@repo/line/secrets';
import type { SecretFinding } from '@repo/line/secrets';
import type { CommitRecord } from '../ports/git.port.ts';

export type OutgoingText = { location: string; text: string };

const SHORT_SHA = 7;

const commitFindings = (commit: CommitRecord): SecretFinding[] => {
  const short = commit.sha.slice(0, SHORT_SHA);
  return [
    ...findSecrets(`commit ${short} message`, commit.message),
    ...commit.paths.flatMap((path) =>
      findSecrets(`commit ${short} file name`, path),
    ),
    ...findSecretsInLines(short, commit.added),
  ];
};

/** Everything that leaves the machine with a push: commits, then the genba text written to the forge. */
export const outgoingFindings = (
  commits: readonly CommitRecord[],
  texts: readonly OutgoingText[],
): SecretFinding[] => [
  ...commits.flatMap(commitFindings),
  ...texts.flatMap(({ location, text }) => findSecrets(location, text)),
];
