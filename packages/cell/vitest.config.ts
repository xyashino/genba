import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    globalSetup: '../host/src/__tests__/support/temp-root.ts',
  },
});
