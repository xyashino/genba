import type { z } from 'zod';
import type { ProcessPort } from '@repo/host/ports/process.port';
import { ForgeError } from './types.ts';
import type { ForgeRef } from './types.ts';

// One process argument may not exceed 128 KiB on Linux; a longer body never reaches the CLI.
export const ARG_BYTES_LIMIT = 131_000;

export type AdapterOptions = {
  host?: string;
  redact?: (text: string) => string;
};

const keepText = (text: string): string => text;

export const runForgeCli = async (
  process: ProcessPort,
  binary: string,
  args: readonly string[],
  cwd: string,
  redact: (text: string) => string = keepText,
): Promise<string> => {
  const result = await process.run(binary, args, cwd);
  if (result.exitCode !== 0) {
    // Only the subcommand is named: the full argv carries whole PR and issue bodies.
    throw new ForgeError(
      `${binary} ${args.slice(0, 2).join(' ')} failed: ${redact(result.stderr.trim())}`,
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
    throw new ForgeError(`${source} returned output the client cannot read`);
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

// Hidden in the issue body so a later upsert of the same key finds its issue.
export const issueMarkerOf = (key: string): string =>
  `<!-- forge:issue:${key} -->`;

// A token may create issues but not edit them: the found issue must stay linked.
export const issueUpdateWarnings = async (
  warnings: string[],
  update: () => Promise<unknown>,
): Promise<string[]> => {
  try {
    await update();
    return warnings;
  } catch (error) {
    if (!(error instanceof ForgeError)) throw error;
    return [...warnings, `issue not updated: ${error.message}`];
  }
};
