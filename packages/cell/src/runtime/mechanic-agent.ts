import type { AgentDefinition } from '@repo/line/line';
import type { JobContext } from './context.ts';

export const mechanicOf = (
  job: Pick<JobContext, 'line' | 'manifest'>,
): AgentDefinition => job.line.mechanic ?? job.manifest.builtin.mechanic;
