import { describe, expect, it } from 'vitest';
import {
  describeFindings,
  findSecrets,
  findSecretsInLines,
  redactSecrets,
} from '../secrets.ts';

// Built at runtime so the repo's own scans never see a whole token in source.
const fake = {
  github: 'gh' + 'p_' + 'a'.repeat(36),
  gitlab: 'glpat' + '-' + 'b'.repeat(20),
  aws: 'AK' + 'IA' + 'C'.repeat(16),
  anthropic: 'sk' + '-ant-' + 'c'.repeat(24),
  openai: 'sk' + '-proj-' + 'd'.repeat(24),
  legacyOpenai: 'sk' + '-' + 'e'.repeat(30),
  keyBlock: [
    '-----BEGIN ' + 'RSA PRIVATE KEY-----',
    'MIIEowIBAAKCAQEA',
    'f'.repeat(40),
    '-----END ' + 'RSA PRIVATE KEY-----',
  ].join('\n'),
};

describe('secret filter', () => {
  it.each([
    ['GitHub token', fake.github],
    ['GitLab token', fake.gitlab],
    ['AWS access key', fake.aws],
    ['Anthropic API key', fake.anthropic],
    ['OpenAI API key', fake.openai],
    ['OpenAI API key', fake.legacyOpenai],
    ['private key', fake.keyBlock],
  ])('finds a %s', (kind, value) => {
    const findings = findSecrets('PR body', `note: ${value}`);

    expect(findings).toEqual([{ kind, location: 'PR body' }]);
  });

  it('finds a token that follows a JSON-escaped newline or an underscore', () => {
    const json = JSON.stringify({ content: 'out:\n' + fake.github });

    expect(findSecrets('run log', json)).toEqual([
      { kind: 'GitHub token', location: 'run log' },
    ]);
    expect(findSecrets('run log', `TOKEN_${fake.aws}`)).toEqual([
      { kind: 'AWS access key', location: 'run log' },
    ]);
  });

  it('redacts a token after a JSON-escaped newline', () => {
    const json = JSON.stringify({ content: 'out:\n' + fake.aws });

    const redacted = redactSecrets(json);

    expect(redacted).not.toContain(fake.aws);
    expect(redacted).toContain('[redacted AWS access key]');
  });

  it('finds a GitHub token followed by an underscore', () => {
    const findings = findSecrets('PR body', `${fake.github}_tail`);

    expect(findings).toEqual([{ kind: 'GitHub token', location: 'PR body' }]);
  });

  it('passes a dashed CSS class that starts with sk-', () => {
    const text =
      'class="sk-circle-fade-dot-wrapper" data-slug=sk-login-form-card';

    expect(findSecrets('PR body', text)).toEqual([]);
  });

  it('redacts each token and the whole key block', () => {
    const text = `a ${fake.aws} b\n${fake.keyBlock}\nc`;

    const redacted = redactSecrets(text);

    expect(redacted).toBe(
      'a [redacted AWS access key] b\n[redacted private key]\nc',
    );
  });

  it('passes ordinary text, short keys and prose', () => {
    const text = 'use sk-short and AKIA12 with the github token pattern docs';

    expect(findSecrets('PR body', text)).toEqual([]);
  });

  it('describes findings by kind and location, never by value', () => {
    const findings = findSecrets('issue body', fake.github);

    const message = describeFindings(findings);

    expect(message).toBe('GitHub token in issue body');
    expect(message).not.toContain(fake.github);
  });

  it('finds a key block split across added lines and names the first line', () => {
    const lines = fake.keyBlock.split('\n').map((text, index) => ({
      path: 'deploy/key.pem',
      line: 10 + index,
      text,
    }));

    const findings = findSecretsInLines('3f2a1b9', lines);

    expect(findings).toEqual([
      {
        kind: 'private key',
        location: '3f2a1b9 deploy/key.pem:10',
      },
    ]);
  });

  it('locates a token by path and line inside a commit', () => {
    const lines = [
      { path: 'a.txt', line: 1, text: 'hello' },
      { path: 'config.ts', line: 7, text: `const k = '${fake.gitlab}'` },
    ];

    const findings = findSecretsInLines('abc1234', lines);

    expect(findings).toEqual([
      { kind: 'GitLab token', location: 'abc1234 config.ts:7' },
    ]);
  });
});
