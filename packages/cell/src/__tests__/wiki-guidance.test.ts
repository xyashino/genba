import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { createNodeFs } from '@repo/host/fs/node-fs';
import { wikiIndexOf } from '../domain/guidance.ts';
import { parseRole, validateRoleGuards } from '../domain/role.ts';
import { promptFooter } from '../runtime/prompt.ts';

const BUILTIN_ROLES_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  '../builtin/roles',
);
const readBuiltinRole = (name: string): string =>
  readFileSync(join(BUILTIN_ROLES_DIR, name, 'ROLE.md'), 'utf8');

const tempDirs: string[] = [];

const makeRepo = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'genba-wiki-'));
  tempDirs.push(dir);
  return dir;
};

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('wiki guidance and kaizen role guards', () => {
  it('indexes markdown wiki pages and renders a compact Wiki section in promptFooter', async () => {
    const repo = makeRepo();
    mkdirSync(join(repo, '.genba/wiki'), { recursive: true });
    writeFileSync(
      join(repo, '.genba/wiki/factory.md'),
      [
        '---',
        'title: Factory scheduling',
        'summary: Claim locks and retry limits',
        'paths: [packages/factory/**]',
        '---',
        '# Factory scheduling',
      ].join('\n'),
    );

    const pages = await wikiIndexOf(createNodeFs(), repo, '.genba/wiki');
    const footer = promptFooter(
      {
        guidance: { rules: [], skills: [], wiki: pages, fallback: [] },
        role: parseRole(readBuiltinRole('builder')),
        workspace: {
          path: repo,
          branch: 'genba/test',
          baseBranch: 'main',
          baseSha: 'abc1234',
        },
        stationDir: join(repo, '.cell/build'),
        operatorCommand: 'genba operator',
        inputs: [],
      },
      ['done'],
    );

    expect(footer).toContain('## Wiki');
    expect(footer).toContain(
      '- `.genba/wiki/factory.md` - Factory scheduling: Claim locks and retry limits [packages/factory/**]',
    );
  });

  it('rejects edits outside .genba/wiki/** for the built-in kaizen role', () => {
    const kaizen = parseRole(readBuiltinRole('kaizen'));

    const violations = validateRoleGuards(
      kaizen,
      {
        changedPaths: ['.genba/wiki/index.md', 'packages/factory/src/app.ts'],
        orderPaths: ['.genba/wiki/index.md', 'packages/factory/src/app.ts'],
        outputs: {
          'report.md': '- updated index',
          'commit.txt': 'docs(wiki): consolidate knowledge\n\n- update index',
        },
      },
      'write',
    );

    expect(violations).toEqual([
      'path "packages/factory/src/app.ts" is outside allowed paths (.genba/wiki/**)',
    ]);
  });
});
