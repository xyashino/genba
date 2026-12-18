const DEFAULT_PROTECTED_PREFIXES: readonly string[] = ['GENBA_'];
const IS_WINDOWS = process.platform === 'win32';
// Patterns: an exact name, or a prefix ending in `*`.
const BASE_ENV = [
  'PATH',
  'HOME',
  'USER',
  'LOGNAME',
  'SHELL',
  'TERM',
  'LANG',
  'LC_*',
  'TZ',
  'HTTP_PROXY',
  'HTTPS_PROXY',
  'NO_PROXY',
  'http_proxy',
  'https_proxy',
  'no_proxy',
  'SSL_CERT_FILE',
  'NODE_EXTRA_CA_CERTS',
  'TMPDIR',
  'TMP',
  'TEMP',
  'XDG_CONFIG_HOME',
  'XDG_DATA_HOME',
  'XDG_CACHE_HOME',
  'XDG_STATE_HOME',
  'SYSTEMROOT',
  'SYSTEMDRIVE',
  'WINDIR',
  'COMSPEC',
  'PATHEXT',
  'USERPROFILE',
  'APPDATA',
  'LOCALAPPDATA',
  'PROGRAMDATA',
  'HOMEDRIVE',
  'HOMEPATH',
];

type Env = Readonly<Record<string, string | undefined>>;

const normalized = (name: string): string =>
  IS_WINDOWS ? name.toUpperCase() : name;

const matches = (name: string, pattern: string): boolean =>
  pattern.endsWith('*')
    ? normalized(name).startsWith(normalized(pattern.slice(0, -1)))
    : normalized(name) === normalized(pattern);

/** Forge and cloud tokens are not on any list, so they never reach a child. */
export const childEnvOf = (
  extra: Readonly<Record<string, string>>,
  inherit: readonly string[] = [],
  parent: Env = process.env,
  protectedPrefixes: readonly string[] = DEFAULT_PROTECTED_PREFIXES,
): Record<string, string> => {
  const patterns = [...BASE_ENV, ...inherit];
  const normalizedPrefixes = protectedPrefixes.map(normalized);
  const inherited = Object.entries(parent).filter(
    (entry): entry is [string, string] =>
      entry[1] !== undefined &&
      !normalizedPrefixes.some((prefix) =>
        normalized(entry[0]).startsWith(prefix),
      ) &&
      patterns.some((pattern) => matches(entry[0], pattern)),
  );
  return { ...Object.fromEntries(inherited), ...extra };
};
