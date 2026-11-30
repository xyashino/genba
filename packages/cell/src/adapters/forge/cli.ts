import type { z } from 'zod';
import { ForgeError } from '../../ports/forge.port.ts';
import type { ForgeRef } from '../../ports/forge.port.ts';
import type { ProcessPort } from '@repo/host/ports/process.port';
import { blocksBody } from '../../domain/description.ts';
import type { Body, Section } from '../../domain/description.ts';
import { redactSecrets } from '@repo/line/secrets';

export const ANDON_LABEL = {
  name: 'genba:andon',
  color: 'D93F0B',
  description: 'Genba escalation waiting for a human',
} as const;

// One process argument may not exceed 128 KiB on Linux; a longer body never reaches the CLI.
export const ARG_BYTES_LIMIT = 131_000;

// Hidden in the issue body so a later escalation of the same order finds its issue.
export const andonMarkerOf = (orderSlug: string): string =>
  `<!-- genba:andon:${orderSlug} -->`;

export const andonBodyOf = (
  orderSlug: string,
  body: readonly Section[],
): Body =>
  blocksBody([...body, { heading: '', text: andonMarkerOf(orderSlug) }]);

// A token may create issues but not edit them: the found issue must stay linked.
export const andonUpdateWarnings = async (
  warnings: string[],
  update: () => Promise<unknown>,
): Promise<string[]> => {
  try {
    await update();
    return warnings;
  } catch (error) {
    if (!(error instanceof ForgeError)) throw error;
    return [...warnings, `andon issue not updated: ${error.message}`];
  }
};

export const runForgeCli = async (
  process: ProcessPort,
  binary: string,
  args: readonly string[],
  cwd: string,
): Promise<string> => {
  const result = await process.run(binary, args, cwd);
  if (result.exitCode !== 0) {
    // Only the subcommand is named: the full argv carries whole PR and issue bodies.
    throw new ForgeError(
      `${binary} ${args.slice(0, 2).join(' ')} failed: ${redactSecrets(result.stderr.trim())}`,
    );
  }
  return result.stdout;
};

// Omitting the flag keeps the forge's current description.
export const bodyArgs = (flag: string, body: string | null): string[] =>
  body === null ? [] : [flag, body];

export const parseForgeJson = <T>(
  schema: z.ZodType<T>,
  stdout: string,
  source: string,
): T => {
  try {
    return schema.parse(JSON.parse(stdout));
  } catch {
    throw new ForgeError(`${source} returned output genba cannot read`);
  }
};

export const createdRefOf = (
  stdout: string,
  pattern: RegExp,
  source: string,
): ForgeRef => {
  const match = pattern.exec(stdout);
  if (match === null) {
    throw new ForgeError(`${source} printed no URL`);
  }
  return { url: match[0], number: Number(match[1]) };
};
