import { execFile, spawn } from 'node:child_process';
import {
  chmodSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
  renameSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const SCRIPT = join(
  import.meta.dirname,
  '../../../../.nitpick/skills/improve-factory/scripts/watch.mjs',
);
const PATH_ENV = 'PATH';
const WAIT_MS = 15_000;
// A fake genba: prints `<command>.json` and fails for failing CI, as the real one does.
const STUB = `#!/bin/sh
cat "$(dirname "$0")/$1.json" || exit 1
[ "$1" != checks ] || exit 1
`;

let bin = '';
let env: NodeJS.ProcessEnv = {};

const answer = (command: string, value: unknown) => {
  const path = join(bin, `${command}.json`);
  writeFileSync(`${path}.next`, JSON.stringify(value));
  renameSync(`${path}.next`, path);
};

const queueWith = (status: string) => ({
  cells: [{}],
  orders: [
    { id: 'ord-1', slug: 'add-thing', status, prUrl: null },
    { id: 'ord-2', slug: 'other', status: 'queued', prUrl: null },
  ],
});

const snapshot = async (...slugs: string[]) =>
  (
    await promisify(execFile)(process.execPath, [SCRIPT, '--once', ...slugs], {
      env,
    })
  ).stdout;

beforeEach(() => {
  bin = mkdtempSync(join(tmpdir(), 'watch-factory-'));
  writeFileSync(join(bin, 'genba'), STUB);
  chmodSync(join(bin, 'genba'), 0o755);
  env = {
    ...process.env,
    [PATH_ENV]: `${bin}${delimiter}${process.env[PATH_ENV]}`,
  };
  answer('queue', queueWith('blocked'));
  answer('incident', [
    {
      id: 'inc-1',
      orderId: 'ord-1',
      reason: 'step_retries_exhausted',
      triageOwner: 'supervisor',
    },
  ]);
  answer('checks', [
    { slug: 'add-thing', state: 'failing', failed: ['verify'], error: null },
  ]);
});

afterEach(() => rmSync(bin, { recursive: true, force: true }));

describe('Factory watcher works when', () => {
  it('shows orders, incidents and failing CI of the watched order', async () => {
    const output = await snapshot('add-thing');

    expect(output).toContain('ORDER add-thing blocked');
    expect(output).toContain(
      'INCIDENT inc-1 add-thing step_retries_exhausted owner=supervisor',
    );
    expect(output).toContain('CI add-thing failing verify');
    expect(output).not.toContain('other');
  });

  it('reports a failed command and still shows the rest', async () => {
    rmSync(join(bin, 'checks.json'));

    const output = await snapshot();

    expect(output).toContain('ERROR checks:');
    expect(output).toContain('ORDER add-thing blocked');
  });

  it('keeps the cause of a multi-line error on one line', async () => {
    writeFileSync(
      join(bin, 'genba'),
      `#!/bin/sh\nprintf '[\\n  {\\n    "path": "waitingOn"\\n  }\\n]\\n' >&2\nexit 1\n`,
    );

    const output = await snapshot();

    expect(output).toContain('ERROR queue: [ { "path": "waitingOn" } ]');
  });

  it(
    'prints only changes and says when a command recovers',
    async () => {
      rmSync(join(bin, 'incident.json'));
      const watcher = spawn(
        process.execPath,
        [SCRIPT, '--interval', '0.1', '--ci-interval', '3600'],
        { env },
      );
      let output = '';
      watcher.stdout.on('data', (chunk: Buffer) => {
        output += chunk.toString();
      });
      const printed = (text: string) =>
        expect.poll(() => output, { timeout: WAIT_MS }).toContain(text);

      try {
        await printed('ERROR incident:');
        answer('incident', []);
        await printed('RECOVERED incident');
        answer('queue', queueWith('delivered'));
        await printed('ORDER add-thing delivered');
      } finally {
        watcher.kill();
      }

      expect(output.match(/ORDER other queued/g)).toHaveLength(1);
      expect(output.match(/ERROR incident:/g)).toHaveLength(1);
    },
    WAIT_MS * 3,
  );
});
