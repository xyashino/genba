#!/usr/bin/env node
// Prints one line per change in the Genba queue, incidents and delivered PR CI. Read only.
import { execFile } from 'node:child_process';
import { statfs } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';

const LOW_DISK_BYTES = 1.5 * 2 ** 30;
const COMMAND_TIMEOUT_MS = 60_000;

const { values, positionals: watched } = parseArgs({
  allowPositionals: true,
  options: {
    once: { type: 'boolean', default: false },
    interval: { type: 'string', default: '45' },
    'ci-interval': { type: 'string', default: '120' },
  },
});

const seen = new Map();

// Repeats a line only after its value changed.
const report = (key, line) => {
  if (seen.get(key) === line) return;
  seen.set(key, line);
  if (line !== '') console.log(line);
};

const isWatched = (slug) => watched.length === 0 || watched.includes(slug);

// `genba checks` exits non-zero on failing CI and still prints its rows.
const genbaJson = (...args) =>
  new Promise((resolve, reject) => {
    execFile(
      'genba',
      [...args, '--json'],
      { timeout: COMMAND_TIMEOUT_MS, maxBuffer: 16 * 2 ** 20 },
      (error, stdout, stderr) => {
        try {
          resolve(JSON.parse(stdout));
        } catch {
          reject(new Error((stderr || error?.message || 'no JSON').trim()));
        }
      },
    );
  });

const attempt = async (name, read) => {
  try {
    await read();
    report(
      `error:${name}`,
      seen.get(`error:${name}`) ? `RECOVERED ${name}` : '',
    );
  } catch (error) {
    const cause = error.message.replace(/\s+/g, ' ').slice(0, 200);
    report(`error:${name}`, `ERROR ${name}: ${cause}`);
  }
};

const slugs = new Map();

const pollQueue = async () => {
  const { cells, orders } = await genbaJson('queue');
  report('cells', `CELLS ${cells.length}`);
  for (const order of orders) {
    slugs.set(order.id, order.slug);
    if (!isWatched(order.slug)) continue;
    report(
      `order:${order.slug}`,
      `ORDER ${order.slug} ${order.status} ${order.prUrl ?? ''}`.trimEnd(),
    );
  }
};

const pollIncidents = async () => {
  for (const incident of await genbaJson('incident')) {
    const slug = slugs.get(incident.orderId) ?? incident.orderId;
    if (!isWatched(slug)) continue;
    report(
      `incident:${incident.id}`,
      `INCIDENT ${incident.id} ${slug} ${incident.reason} owner=${incident.triageOwner}`,
    );
  }
};

const pollChecks = async () => {
  for (const row of await genbaJson('checks')) {
    if (!isWatched(row.slug)) continue;
    const detail = row.error ?? row.failed.join(', ');
    report(`ci:${row.slug}`, `CI ${row.slug} ${row.state} ${detail}`.trimEnd());
  }
};

const pollDisk = async () => {
  const { bavail, bsize } = await statfs(tmpdir());
  report('disk', bavail * bsize < LOW_DISK_BYTES ? `LOW DISK ${tmpdir()}` : '');
};

let checkedAt = -Infinity;
for (;;) {
  await attempt('queue', pollQueue);
  await attempt('incident', pollIncidents);
  if (Date.now() - checkedAt >= Number(values['ci-interval']) * 1000) {
    checkedAt = Date.now();
    await attempt('checks', pollChecks);
  }
  await attempt('disk', pollDisk);
  if (values.once) break;
  await sleep(Number(values.interval) * 1000);
}
