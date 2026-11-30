import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import setup from './temp-root.ts';

setup();

const root = process.env['TMPDIR'] ?? '';
const script = join(root, 'long-run.ts');
writeFileSync(script, 'setInterval(() => {}, 1000);\n');
const worker = spawn(process.execPath, [script], { stdio: 'ignore' });
console.log(JSON.stringify({ root, worker: worker.pid }));

setInterval(() => {}, 1000);
