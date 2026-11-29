// Filter only: it catches the token formats below and cannot catch every secret.
const SECRET_PATTERNS = [
  {
    kind: 'private key',
    pattern:
      /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----[\s\S]*?(?:-----END (?:[A-Z0-9]+ )*PRIVATE KEY-----|$)/g,
  },
  {
    kind: 'GitHub token',
    // No word boundaries: a token may follow a JSON-escaped `\n` or a `_`, and both count as word characters.
    pattern: /(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{22,})/g,
  },
  {
    kind: 'GitLab token',
    pattern: /glpat-[A-Za-z0-9_-]{20,}/g,
  },
  {
    kind: 'AWS access key',
    pattern: /(?:AKIA|ASIA)[0-9A-Z]{16}/g,
  },
  {
    kind: 'Anthropic API key',
    pattern: /sk-ant-[A-Za-z0-9_-]{20,}/g,
  },
  {
    kind: 'OpenAI API key',
    // Legacy keys have no prefix and no dashes: a dashed CSS class or slug must not match.
    pattern:
      /sk-(?!ant-)(?:(?:proj|svcacct|admin)-[A-Za-z0-9_-]{20,}|[A-Za-z0-9]{20,})/g,
  },
] as const;

export type SecretKind = (typeof SECRET_PATTERNS)[number]['kind'];

export type SecretFinding = { kind: SecretKind; location: string };

export type ScannedLine = { path: string; line: number; text: string };

const matchesOf = (text: string): { kind: SecretKind; index: number }[] =>
  SECRET_PATTERNS.flatMap(({ kind, pattern }) =>
    [...text.matchAll(pattern)].map((match) => ({
      kind,
      index: match.index,
    })),
  );

const lineOffsetsOf = (
  lines: readonly ScannedLine[],
): { start: number; line: ScannedLine }[] => {
  let start = 0;
  return lines.map((line) => {
    const entry = { start, line };
    start += line.text.length + 1;
    return entry;
  });
};

export const redactSecrets = (text: string): string =>
  SECRET_PATTERNS.reduce(
    (redacted, { kind, pattern }) =>
      redacted.replace(pattern, `[redacted ${kind}]`),
    text,
  );

/** Redacts every string inside a value, so a report or outcome can be sent without its own scan. */
export const redactStrings = <T>(value: T): T => {
  if (typeof value === 'string') return redactSecrets(value) as T;
  if (Array.isArray(value)) return value.map(redactStrings) as T;
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [key, redactStrings(entry)]),
    ) as T;
  }
  return value;
};

/** `location` must already be free of values; it is redacted again as a guard. */
export const findSecrets = (location: string, text: string): SecretFinding[] =>
  matchesOf(text).map(({ kind }) => ({
    kind,
    location: redactSecrets(location),
  }));

/**
 * Scans lines added to files of one commit: each file's added lines are joined
 * so a key block spanning several lines is still found.
 */
export const findSecretsInLines = (
  commit: string,
  lines: readonly ScannedLine[],
): SecretFinding[] => {
  const byPath = new Map<string, ScannedLine[]>();
  for (const line of lines) {
    byPath.set(line.path, [...(byPath.get(line.path) ?? []), line]);
  }
  return [...byPath.values()].flatMap((entries) => {
    const text = entries.map((entry) => entry.text).join('\n');
    const offsets = lineOffsetsOf(entries);
    return matchesOf(text).map(({ kind, index }) => {
      const hit = [...offsets].reverse().find((entry) => entry.start <= index)!;
      return {
        kind,
        location: redactSecrets(`${commit} ${hit.line.path}:${hit.line.line}`),
      };
    });
  });
};

export const describeFindings = (findings: readonly SecretFinding[]): string =>
  findings.map(({ kind, location }) => `${kind} in ${location}`).join('; ');
