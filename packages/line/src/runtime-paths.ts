export const DAEMON_HOST = '127.0.0.1';
export const MANIFEST_PATH = '.genba/config.json';
export const LINES_DIR = '.genba/lines';
export const ROLES_DIR = '.genba/roles';
export const PR_TEMPLATE_PATH = '.genba/templates/pr.md';
export const MEMORY_DIR = '.genba/memory';
export const KNOWLEDGE_DIR = 'knowledge';
export const NOTES_DIR = 'notes';
export const SESSIONS_DIR = 'sessions';
export const DECISIONS_DIR = 'decisions';
export const ORDERS_DIR = 'orders';
export const DEFAULT_GUIDANCE_DIRS = {
  rules: '.agents/rules',
  skills: '.agents/skills',
};
export const DATA_DIR = '.genba-local';
export const WORKTREES_DIR = '.worktrees';
export const CELL_DIR = '.cell';
export const DB_FILE = 'genba.db';
export const CLI_TOKEN_FILE = 'cli-token';
export const ADDR_FILE = 'addr';
export const CELLS_FILE = 'cells.json';
export const PORT_ENV = 'GENBA_PORT';
export const CELL_TOKEN_ENV = 'GENBA_CELL_TOKEN';
export const DAEMON_URL_ENV = 'GENBA_DAEMON_URL';
export const REPO_ROOT_ENV = 'GENBA_REPO_ROOT';
export const SLOT_ENV = 'GENBA_SLOT';
export const PORT_BASE_ENV = 'GENBA_PORT_BASE';
export const DB_NAME_ENV = 'GENBA_DB_NAME';

// Names come from order files and line YAML, so they must not escape their folder.
export const isAssetName = (name: string): boolean =>
  /^[a-z0-9][a-z0-9_-]*$/i.test(name);

export const linePathOf = (name: string): string => `${LINES_DIR}/${name}.yml`;

export const decisionsDirOf = (memoryDir: string): string =>
  `${memoryDir}/${DECISIONS_DIR}`;

export const rolePathOf = (name: string): string => `${ROLES_DIR}/${name}.md`;

/** A rule names a folder or a file; the `.md` extension is optional. */
export const rulePathsOf = (dir: string, name: string): string[] => [
  `${dir}/${name}`,
  `${dir}/${name}.md`,
];

export const skillPathOf = (dir: string, name: string): string =>
  `${dir}/${name}/SKILL.md`;

export const portOf = (value: string | undefined): number | null => {
  if (value === undefined) return null;
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error(`${PORT_ENV} must be a port number, found "${value}"`);
  }
  return port;
};

export const daemonUrlOf = (port: number): string =>
  `http://${DAEMON_HOST}:${port}`;

export const dbNameOf = (project: string, slotIndex: number): string => {
  const sanitized = project
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '');
  return `${sanitized === '' ? 'genba' : sanitized}_slot_${slotIndex}`;
};

export const toPosixPath = (path: string): string => path.replaceAll('\\', '/');

export const isEscapingPath = (path: string): boolean => {
  const posix = toPosixPath(path);
  return (
    posix.startsWith('/') ||
    /^[A-Za-z]:/.test(posix) ||
    posix.split('/').includes('..')
  );
};
