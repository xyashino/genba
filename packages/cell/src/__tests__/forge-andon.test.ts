import { describe, expect, it } from 'vitest';
import { createForgeRouter } from '../adapters/forge/forge.ts';
import { createFakeForge } from './support/forge-fixture.ts';

const FORGES = [
  { binary: 'gh', provider: 'github', update: 'api' },
  { binary: 'glab', provider: 'gitlab', update: 'issue update' },
] as const;

const setup = (forge: (typeof FORGES)[number]) => {
  const fake = createFakeForge(forge.binary);
  const port = createForgeRouter({
    process: fake.process,
    git: { remoteUrl: async () => null },
    config: { provider: forge.provider },
  });
  const andon = {
    cwd: fake.cwd,
    orderSlug: 'add-login',
    title: 'genba andon: Add login',
    body: [{ heading: 'Failure', text: 'quality gate failed' }],
  };
  return { fake, port, andon };
};

describe.each(FORGES)('$binary andon issue update', (forge) => {
  it('keeps the issue linked and warns when the update is refused', async () => {
    const { fake, port, andon } = setup(forge);
    const first = await port.upsertAndonIssue(andon);
    fake.update((state) => {
      state.failing.push(forge.update);
    });

    const again = await port.upsertAndonIssue(andon);

    expect(again).toMatchObject({ url: first.url, number: first.number });
    expect(again.warnings.join()).toContain('andon issue not updated');
    expect(fake.read().issues).toHaveLength(1);
  });

  it('updates the same issue once the forge accepts edits again', async () => {
    const { fake, port, andon } = setup(forge);
    await port.upsertAndonIssue(andon);
    fake.update((state) => {
      state.failing.push(forge.update);
    });
    await port.upsertAndonIssue(andon);
    fake.update((state) => {
      state.failing = [];
    });

    const retried = await port.upsertAndonIssue({
      ...andon,
      body: [{ heading: 'Failure', text: 'still red' }],
    });

    expect(retried.warnings).toEqual([]);
    expect(fake.read().issues).toHaveLength(1);
    expect(fake.read().issues[0]?.body).toContain('still red');
  });
});
