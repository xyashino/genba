import { describe, expect, it } from 'vitest';
import { childEnvOf } from '../child-env.ts';
import { createRunnerCatalog } from '../catalog.ts';

const catalog = createRunnerCatalog(async () => true);
const claudeAuth = catalog.authEnv('claude');

const parent = {
  PATH: '/usr/bin:/bin',
  HOME: '/home/dev',
  LANG: 'en_US.UTF-8',
  TMPDIR: '/tmp',
  ANTHROPIC_API_KEY: 'fake-anthropic',
  OPENAI_API_KEY: 'fake-openai',
  GH_TOKEN: 'fake-gh',
  GITHUB_TOKEN: 'fake-github',
  GITLAB_TOKEN: 'fake-gitlab',
  AWS_SECRET_ACCESS_KEY: 'fake-aws',
  GENBA_CYCLE_TOKEN: 'fake-cycle',
  SSH_AUTH_SOCK: '/tmp/agent.sock',
  XDG_RUNTIME_DIR: '/run/user/1000',
  MY_TEST_DB: 'postgres://fake',
};

describe('child environment', () => {
  it('drops forge, cloud and genba tokens', () => {
    const env = childEnvOf({}, claudeAuth, parent);

    expect(env).not.toHaveProperty('GH_TOKEN');
    expect(env).not.toHaveProperty('GITHUB_TOKEN');
    expect(env).not.toHaveProperty('GITLAB_TOKEN');
    expect(env).not.toHaveProperty('AWS_SECRET_ACCESS_KEY');
    expect(env).not.toHaveProperty('GENBA_CYCLE_TOKEN');
  });

  it('keeps base variables and only the active runner auth variables', () => {
    const env = childEnvOf({}, claudeAuth, parent);

    expect(env).toMatchObject({
      PATH: '/usr/bin:/bin',
      HOME: '/home/dev',
      LANG: 'en_US.UTF-8',
      TMPDIR: '/tmp',
      ANTHROPIC_API_KEY: 'fake-anthropic',
    });
    expect(env).not.toHaveProperty('OPENAI_API_KEY');
  });

  it('keeps proxy and CA variables so agents reach the network behind a proxy', () => {
    const env = childEnvOf({}, claudeAuth, {
      ...parent,
      HTTPS_PROXY: 'http://proxy:3128',
      NODE_EXTRA_CA_CERTS: '/etc/ssl/corp.pem',
    });

    expect(env).toMatchObject({
      HTTPS_PROXY: 'http://proxy:3128',
      NODE_EXTRA_CA_CERTS: '/etc/ssl/corp.pem',
    });
  });

  it('drops the SSH agent and the runtime folder', () => {
    const env = childEnvOf({}, claudeAuth, parent);

    expect(env).not.toHaveProperty('SSH_AUTH_SOCK');
    expect(env).not.toHaveProperty('XDG_RUNTIME_DIR');
  });

  it('adds the variables the run sets itself', () => {
    const env = childEnvOf(
      { GENBA_OPERATOR_URL: 'http://127.0.0.1:1', FAKE_FLAG: 'on' },
      claudeAuth,
      parent,
    );

    expect(env).toMatchObject({
      GENBA_OPERATOR_URL: 'http://127.0.0.1:1',
      FAKE_FLAG: 'on',
    });
  });

  it('passes repo-listed variables only when the repo lists them', () => {
    expect(childEnvOf({}, [], parent)).not.toHaveProperty('MY_TEST_DB');
    expect(childEnvOf({}, ['MY_TEST_DB'], parent)).toHaveProperty(
      'MY_TEST_DB',
      'postgres://fake',
    );
  });

  it('matches prefix patterns in the allowlist', () => {
    expect(
      childEnvOf({}, ['MY_TEST_*'], { ...parent, MY_TEST_HOST: 'db' }),
    ).toHaveProperty('MY_TEST_HOST', 'db');
  });

  it('blocks default GENBA_ prefix even when listed in inherit', () => {
    expect(childEnvOf({}, ['GENBA_*'], parent)).not.toHaveProperty(
      'GENBA_CYCLE_TOKEN',
    );
  });

  it('blocks custom protectedPrefixes while allowing non-protected prefixes', () => {
    const customParent = {
      ...parent,
      CUSTOM_SECRET: 'secret',
    };

    const env = childEnvOf({}, ['CUSTOM_*', 'GENBA_*'], customParent, [
      'CUSTOM_',
    ]);

    expect(env).not.toHaveProperty('CUSTOM_SECRET');
    expect(env).toHaveProperty('GENBA_CYCLE_TOKEN', 'fake-cycle');
  });

  it('allows all inherited variables when protectedPrefixes is empty', () => {
    const env = childEnvOf({}, ['GENBA_*'], parent, []);

    expect(env).toHaveProperty('GENBA_CYCLE_TOKEN', 'fake-cycle');
  });
});
