import { config } from '@repo/nitpick/config';
import { aodiFramework } from '@repo/nitpick/rules/aodi-framework';
import { decisionLog } from '@repo/nitpick/rules/decision-log';
import { richCommit } from '@repo/nitpick/rules/rich-commit';
import { mswBackendMocks } from '@repo/nitpick/rules/msw-backend-mocks';

export default config({
  output: [
    {
      path: '.agents',
      root: 'AGENTS.md',
      toc: { agents: false, skills: false },
      triggers: true,
    },
    { path: '.claude', root: 'AGENTS.md', mirror: true },
    { path: '.', root: 'AGENTS.md', copy: true },
    { path: '.', root: 'CLAUDE.md', copy: true },
  ],
  entry: { doc: { file: './entry.md' } },
  settings: {
    mcpFiles: ['.mcp.json', '.cursor/mcp.json', '.agents/mcp_config.json'],
    mcp: {
      playwright: { command: 'npx', args: ['@playwright/mcp@latest'] },
    },
    permissions: {
      allow: [
        'mcp__playwright__*',
        'Bash(git checkout -b *)',
        'Bash(git switch -c *)',
        'Bash(git branch *)',
        'Bash(git add *)',
        'Bash(git commit *)',
        'Bash(git push -u origin *)',
        'Bash(git push origin *)',
      ],
    },
    attribution: { commit: '', pr: '' },
  },
  skills: {
    'black-box-tester': { source: './skills/black-box-tester' },
    caveman: { source: './skills/caveman' },
    clarify: { source: './skills/clarify' },
    clone: { source: './skills/clone' },
    'create-order': { source: './skills/create-order' },
    'create-pr': { source: './skills/create-pr' },
    'do-ui': { source: './skills/do-ui' },
    'eval-order': { source: './skills/eval-order' },
    evidence: { source: './skills/evidence' },
    'improve-factory': { source: './skills/improve-factory' },
    'plan-be': { source: './skills/plan-be' },
    'plan-db': { source: './skills/plan-db' },
    'plan-requirements': { source: './skills/plan-requirements' },
    'setup-genba': { source: './skills/setup-genba' },
    sloth: { source: './skills/sloth' },
    'supervise-orders': { source: './skills/supervise-orders' },
    'witch-doctor': { source: './skills/witch-doctor' },
  },
  refs: {
    'aodi-framework': aodiFramework,
  },
  rules: {
    git: {
      'rich-commit': richCommit,
    },
    testing: {
      'msw-backend-mocks': {
        ...mswBackendMocks,
        doc: { file: './rules/msw-backend-mocks.md' },
      },
    },
    general: {
      'decision-log': decisionLog({
        scopes: [
          /^(repo|genba|hub|obeya|contracts|prompt|runners|nitpick|contract-kit|sqlite-kit|eslint-config|typescript-config|docs|ci)(\/[a-z][a-z0-9-]*)?$/,
        ],
      }),
    },
  },
  ruleFiles: {
    git: { file: './rules/git.md' },
    testing: { file: './rules/testing.md' },
    general: { file: './rules/general.md' },
    coding: { file: './rules/coding.md' },
    security: { file: './rules/security.md' },
    typescript: { file: './rules/typescript.md' },
  },
});
