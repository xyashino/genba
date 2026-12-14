import { parseDocument, stringify } from 'yaml';
import { DREAM_LINE } from '@repo/line/memory';
import { linePathOf } from '@repo/line/runtime-paths';
import type { DetectedProject } from '../domain/detect-project.ts';
import { BUILTIN_LINES } from './registry.ts';

const TEMPLATE_RUNNER = 'claude';
const ROOT_HOOK = { timeout: '2m', exec: ['git fetch origin'] };
const WORKTREE_TIMEOUT = '10m';

export type Asset = { path: string; text: string };

export type LineValues = {
  project: Pick<DetectedProject, 'setup' | 'verify'>;
  runner: string;
  hasOrigin: boolean;
};

type Template = {
  name: string;
  description: string;
  operators?: Record<string, { runner?: string; model?: string }>;
  stations: { kind: string; exec?: string[] }[];
};

const lineTextOf = (
  template: string,
  { project, runner, hasOrigin }: LineValues,
): string => {
  const { name, description, ...line } = parseDocument(
    template,
  ).toJS() as Template;
  if (runner !== TEMPLATE_RUNNER && line.operators !== undefined) {
    // Template model names are claude's, so another CLI uses its own default.
    for (const [key, agent] of Object.entries(line.operators)) {
      if (agent.runner !== undefined) agent.runner = runner;
      delete agent.model;
      if (Object.keys(agent).length === 0) delete line.operators[key];
    }
    if (Object.keys(line.operators).length === 0) delete line.operators;
  }
  for (const station of line.stations) {
    if (station.kind === 'inspection') station.exec = [...project.verify];
  }
  const needsSetup = name !== DREAM_LINE && project.setup.length > 0;
  const changeover = {
    ...(hasOrigin ? { root: ROOT_HOOK } : {}),
    ...(needsSetup
      ? { worktree: { timeout: WORKTREE_TIMEOUT, exec: project.setup } }
      : {}),
  };
  return stringify(
    {
      name,
      description,
      ...(Object.keys(changeover).length > 0 ? { changeover } : {}),
      ...line,
    },
    { aliasDuplicateObjects: false },
  );
};

/** The line files `genba init` writes. Built-in roles are used directly unless overridden in `.genba/roles/`. */
export const templateAssets = (values: LineValues): Asset[] =>
  Object.entries(BUILTIN_LINES).map(([name, template]) => ({
    path: linePathOf(name),
    text: lineTextOf(template, values),
  }));
