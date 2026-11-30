import { describe, expect, it } from 'vitest';
import { createHerdrRunner } from '../adapters/runners/herdr.ts';
import { createProcessAdapter } from '@repo/host/process/spawn';
import { HERDR_WINDOWS_MESSAGE } from '@repo/line/manifest';

const PANE_RUN = {
  command: 'claude',
  args: ['-p', 'hi'],
  cwd: '.',
  env: {},
  logPath: '.cell/build/step.log',
  pane: { workspace: 'genba', tab: 'order', logsCommand: 'tail' },
};

const workspaces = { ensure: async () => 'w1', remove: async () => undefined };

describe('herdr on Windows', () => {
  it('refuses a pane run with a pointer to headless mode', async () => {
    // Arrange
    const runner = createHerdrRunner({
      process: createProcessAdapter(),
      workspaces,
      repoRoot: '.',
      platform: 'win32',
    });

    // Act
    const start = runner.start(PANE_RUN);

    // Assert
    await expect(start).rejects.toThrow(HERDR_WINDOWS_MESSAGE);
  });
});
