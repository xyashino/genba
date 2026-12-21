import { detectForgeRemote as detectRemote } from '@repo/forge/detect';
import { createGitClient } from '@repo/forge/git';
import { createNodeFs } from '@repo/host/fs/node-fs';
import type { ProcessPort } from '@repo/host/ports/process.port';
import { createRunnerCatalog as buildRunnerCatalog } from '@repo/runners/catalog';
import type {
  ModelInfo as RunnerModelInfo,
  ModelsResult as RunnerModelsResult,
  RunnerCatalogPort as RunnerCatalog,
  RuntimeInfo as RunnerRuntimeInfo,
} from '@repo/runners/runner.port';
import { createForgeRouter as buildForgeRouter } from './adapters/forge/forge.ts';
import { BUILTIN_ROLES as builtinRoles } from './builtin/registry.ts';
import { resolveGuidance as resolveGuidanceFiles } from './domain/guidance.ts';
import {
  compileHerdrTemplate as compileTemplate,
  parseHerdrTemplateMeta as parseTemplateMeta,
  sanitizeTemplateName as sanitizeName,
  type HerdrTemplateGuidance as TemplateGuidance,
  type HerdrTemplateInput as TemplateInput,
  type HerdrTemplateMeta as TemplateMeta,
  type HerdrTemplateOutput as TemplateOutput,
} from './domain/herdr-template.ts';
import {
  guidanceOf as roleGuidanceOf,
  parseRole as parseRoleMarkdown,
} from './domain/role.ts';
import type { ForgePort as Forge } from './ports/forge.port.ts';
import type { GitPort as Git } from './ports/git.port.ts';

export const BUILTIN_ROLES = builtinRoles;
export const compileHerdrTemplate = compileTemplate;
export const createForgeRouter = buildForgeRouter;
export const detectForgeRemote = detectRemote;
export const createGitAdapter = (process: ProcessPort): Git =>
  createGitClient(process, createNodeFs());
export const createRunnerCatalog = buildRunnerCatalog;
export const guidanceOf = roleGuidanceOf;
export const parseHerdrTemplateMeta = parseTemplateMeta;
export const parseRole = parseRoleMarkdown;
export const resolveGuidance = resolveGuidanceFiles;
export const sanitizeTemplateName = sanitizeName;

export type ForgePort = Forge;
export type GitPort = Git;
export type HerdrTemplateGuidance = TemplateGuidance;
export type HerdrTemplateInput = TemplateInput;
export type HerdrTemplateMeta = TemplateMeta;
export type HerdrTemplateOutput = TemplateOutput;
export type ModelInfo = RunnerModelInfo;
export type ModelsResult = RunnerModelsResult;
export type RunnerCatalogPort = RunnerCatalog;
export type RuntimeInfo = RunnerRuntimeInfo;
