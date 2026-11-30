import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { Config } from '../config.ts';

const repoRoot = join(import.meta.dirname, '..', '..', '..', '..');
const nitpickDir = join(repoRoot, '.nitpick');
const skillsDir = join(nitpickDir, 'skills');
const { default: repo } = (await import(
  pathToFileURL(join(nitpickDir, 'config.ts')).href
)) as { default: Config };

const NEW_SKILLS = [
  'supervise-orders',
  'setup-genba',
  'create-pr',
  'improve-factory',
];
const REMOVED =
  /async-implement|boss-factory|factory-install|feature-workflow|run-workflow|plan-domain|plan-fe|plan-ui|romantic-app|omino|ask_question|run_workflow|best-of-n|TodoWrite/;
const LINK = /\]\(([^)\s]+)\)/g;
const REPO_PATH =
  /`((?:apps|packages|docs|scripts|decisions|\.agents|\.genba|\.nitpick)\/[^`\s*<>]+)`/g;
const TEXT_FILE = /\.(md|ts|js|cjs|mjs|json)$/;

const walk = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? walk(path) : [path];
  });

const nitpickTextFiles = () =>
  walk(nitpickDir).filter((file) => TEXT_FILE.test(file));

const linksOf = (text: string) =>
  [...text.matchAll(LINK)].map((match) => match[1] ?? '');

describe('Skills tree works when', () => {
  it('config lists exactly the skills on disk', () => {
    const onDisk = readdirSync(skillsDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();
    expect(Object.keys(repo.skills ?? {}).sort()).toEqual(onDisk);
  });

  it('has no link to a file: url or a missing relative file', () => {
    const problems = nitpickTextFiles()
      .filter((file) => file.endsWith('.md'))
      .flatMap((file) =>
        linksOf(readFileSync(file, 'utf8'))
          .filter((link) => !/^(https?:|mailto:|#)|\{\{/.test(link))
          .flatMap((link) => {
            if (link.startsWith('file:')) return [`${file}: ${link}`];
            const target = resolve(dirname(file), link.split('#')[0] ?? '');
            return existsSync(target) ? [] : [`${file}: ${link}`];
          }),
      );
    expect(problems).toEqual([]);
  });

  it('names no removed skill, tool or repo', () => {
    const hits = nitpickTextFiles().flatMap((file) =>
      readFileSync(file, 'utf8')
        .split('\n')
        .filter((line) => REMOVED.test(line))
        .map((line) => `${file}: ${line.trim()}`),
    );
    expect(hits).toEqual([]);
  });

  it('names no repo path that is missing', () => {
    const problems = nitpickTextFiles()
      .filter((file) => file.endsWith('.md'))
      .flatMap((file) =>
        [...readFileSync(file, 'utf8').matchAll(REPO_PATH)]
          .map((match) => match[1] ?? '')
          .filter((path) => !existsSync(join(repoRoot, path)))
          .map((path) => `${file}: ${path}`),
      );
    expect(problems).toEqual([]);
  });

  it.each(NEW_SKILLS)('%s names no sf, HQ or .factory', (name) => {
    const text = readFileSync(join(skillsDir, name, 'SKILL.md'), 'utf8');
    expect(text).not.toMatch(/\bsf\b|\bHQ\b|\.factory\b/);
  });
});
