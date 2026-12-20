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
import { knowledgeIndexOf } from '../domain/guidance.ts';
import { parseRole, validateRoleGuards } from '../domain/role.ts';
import { promptFooter } from '../runtime/prompt.ts';

const BUILTIN_ROLES_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  '../builtin/roles',
);
const readBuiltinRole = (group: 'builtin' | 'suggest', name: string): string =>
  readFileSync(join(BUILTIN_ROLES_DIR, group, name, 'ROLE.md'), 'utf8');

const tempDirs: string[] = [];

const makeRepo = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'genba-memory-'));
  tempDirs.push(dir);
  return dir;
};

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('memory guidance and kaizen role guards', () => {
  it('indexes markdown wiki pages and renders a compact Memory section in promptFooter', async () => {
    const repo = makeRepo();
    mkdirSync(join(repo, '.genba/memory/knowledge'), { recursive: true });
    mkdirSync(join(repo, '.genba/memory/sessions'), { recursive: true });
    writeFileSync(join(repo, '.genba/memory/sessions/ord-1.md'), '# Run');
    writeFileSync(
      join(repo, '.genba/memory/knowledge/factory.md'),
      [
        '---',
        'title: Factory scheduling',
        'summary: Claim locks and retry limits',
        'paths: [packages/factory/**]',
        '---',
        '# Factory scheduling',
      ].join('\n'),
    );

    const pages = await knowledgeIndexOf(createNodeFs(), repo, '.genba/memory');
    const footer = promptFooter(
      {
        guidance: {
          rules: [],
          skills: [],
          memory: { dir: '.genba/memory', pages },
          fallback: [],
        },
        role: parseRole(readBuiltinRole('suggest', 'builder')),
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

    expect(footer).toContain('## Memory');
    expect(footer).toContain(
      '- `.genba/memory/knowledge/factory.md` - Factory scheduling: Claim locks and retry limits [packages/factory/**]',
    );
    expect(footer).toContain('Search `.genba/memory/notes/`');
    expect(footer).not.toContain('sessions/ord-1.md');
  });

  it('rejects edits outside .genba/memory/** for the built-in kaizen role', () => {
    const kaizen = parseRole(readBuiltinRole('builtin', 'kaizen'));

    const violations = validateRoleGuards(
      kaizen,
      {
        changedPaths: [
          '.genba/memory/knowledge/index.md',
          'packages/factory/src/app.ts',
        ],
        orderPaths: [
          '.genba/memory/knowledge/index.md',
          'packages/factory/src/app.ts',
        ],
        outputs: {
          'report.md': '- updated index',
          'commit.txt': 'docs(memory): consolidate knowledge\n\n- update index',
        },
      },
      'write',
    );

    expect(violations).toEqual([
      'path "packages/factory/src/app.ts" is outside allowed paths (.genba/memory/**)',
    ]);
  });
});
