import { config } from '@repo/eslint-config/base';

const HTTP = {
  group: ['hono', 'hono/*'],
  message: 'Only app.ts and adapters import Hono.',
};

const ADAPTERS = {
  // Leading `#` starts a comment in gitignore-style `group` patterns.
  group: ['**/adapters/**', '\\#adapters/**'],
  message: 'Inner layers depend on ports, never on adapters.',
};

const GENBA = {
  group: ['@repo/genba', '@repo/genba/**'],
  message: 'The factory never imports the app that hosts it.',
};

const REACTIVE = {
  group: ['rxjs', 'rxjs/*', '@repo/eda', '@repo/eda/*'],
  message:
    'RxJS and @repo/eda stay in adapters, outside domain and application.',
};

const restricted = (patterns) => ({
  'no-restricted-imports': ['error', { patterns }],
});

export default [
  ...config,
  { files: ['src/**/*.ts', 'test/**/*.ts'], rules: restricted([GENBA]) },
  {
    files: ['src/domain/**/*.ts'],
    ignores: ['src/domain/**/__tests__/**'],
    rules: restricted([
      GENBA,
      HTTP,
      ADAPTERS,
      REACTIVE,
      {
        group: [
          'drizzle-orm',
          'drizzle-orm/*',
          'bun:sqlite',
          'node:*',
          '@repo/host/**',
          '**/db/**',
          '\\#db/**',
          '**/application/**',
          '\\#application/**',
        ],
        message: 'The domain is pure: no I/O, database, or application code.',
      },
    ]),
  },
  {
    files: ['src/application/**/*.ts'],
    rules: restricted([GENBA, HTTP, ADAPTERS, REACTIVE]),
  },
  {
    files: ['src/application/core/procedure.ts'],
    rules: restricted([
      GENBA,
      HTTP,
      ADAPTERS,
      REACTIVE,
      {
        group: ['zod', 'zod/*', './schema/**', '\\#application/core/schema/**'],
        message:
          'The procedure engine stays schema-agnostic; keep Zod in core/schema/.',
      },
    ]),
  },
  {
    files: ['src/db/**/*.ts'],
    rules: restricted([
      GENBA,
      HTTP,
      ADAPTERS,
      REACTIVE,
      {
        group: ['**/application/**', '\\#application/**'],
        message: 'The database never calls procedures.',
      },
    ]),
  },
];
