// Stands in for `gh` and `glab`. Unknown subcommands and flags fail, as in the real CLIs.
import {
  closeSync,
  openSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { FORGE_STATE_ENV } from './forge-state.ts';
import type { FakeForgeState, FakeItem } from './forge-state.ts';

const [CLI, ...args] = process.argv.slice(2) as ['gh' | 'glab', ...string[]];
const words = args[0] === 'api' ? 1 : 2;
const command = args.slice(0, words).join(' ');
const statePath = process.env[FORGE_STATE_ENV]!;
// Parallel Cells call the stub at once: one process owns the state file until it exits.
const lockPath = `${statePath}.lock`;
for (;;) {
  try {
    closeSync(openSync(lockPath, 'wx'));
    break;
  } catch {
    Bun.sleepSync(5);
  }
}
process.on('exit', () => unlinkSync(lockPath));
const state = JSON.parse(readFileSync(statePath, 'utf8')) as FakeForgeState;

const SPECS: Record<'gh' | 'glab', Record<string, string[]>> = {
  gh: {
    'pr list': ['--head=', '--state=', '--json=', '--limit='],
    'pr create': ['--base=', '--head=', '--title=', '--body=', '--draft'],
    api: ['--method=', '--hostname=', '--raw-field='],
    'pr ready': ['--undo'],
    'pr view': ['--json='],
    'issue list': ['--label=', '--state=', '--json=', '--limit='],
    'issue create': ['--label=', '--title=', '--body='],
    'label create': ['--color=', '--description='],
    'auth status': ['--hostname='],
  },
  glab: {
    'mr list': ['--source-branch=', '--output='],
    'mr create': [
      '--source-branch=',
      '--target-branch=',
      '--title=',
      '--description=',
      '--draft',
      '--yes',
    ],
    'mr update': [
      '--target-branch=',
      '--title=',
      '--description=',
      '--draft',
      '--ready',
      '--yes',
    ],
    'mr view': ['--output='],
    api: [],
    'issue list': ['--label=', '--output=', '--page=', '--per-page='],
    'issue create': ['--label=', '--title=', '--description=', '--yes'],
    'issue update': ['--title=', '--description='],
    'label create': ['--name=', '--color=', '--description='],
    'auth status': ['--hostname='],
  },
};

// Limits of the real forges; the argument cap is the kernel's per-argument size.
const LIMITS = {
  gh: { title: 256, body: 65_536 },
  glab: { title: 255, body: 1_000_000 },
} as const;
const ARG_BYTES = 131_072;

function fail(message: string): never {
  process.stderr.write(`${message}\n`);
  process.exit(1);
}

const allowed = SPECS[CLI][command] ?? fail(`unknown command ${command}`);
const values: Record<string, string> = {};
const switches = new Set<string>();
const positional: string[] = [];
const fields: Record<string, string> = {};
for (let i = words; i < args.length; i += 1) {
  const arg = args[i]!;
  if (!arg.startsWith('--')) positional.push(arg);
  else if (arg === '--raw-field' && allowed.includes(`${arg}=`)) {
    const [key, ...rest] = args[(i += 1)]!.split('=');
    fields[key!] = rest.join('=');
  } else if (allowed.includes(`${arg}=`))
    values[arg.slice(2)] = args[(i += 1)]!;
  else if (allowed.includes(arg)) switches.add(arg.slice(2));
  else fail(`unknown flag ${arg}`);
}
if (args.some((arg) => Buffer.byteLength(arg) > ARG_BYTES)) {
  fail('argument list too long');
}

state.calls.push(command);
const save = () => writeFileSync(statePath, JSON.stringify(state));
save();
if (state.failing.includes(command)) fail(`${CLI}: HTTP 502`);

const print = (value: unknown) => process.stdout.write(JSON.stringify(value));
const github = CLI === 'gh';
const limits = LIMITS[CLI];
const base = github
  ? 'https://github.com/acme/app'
  : 'https://gitlab.com/acme/app';
const byNumber = (list: FakeItem[]): FakeItem =>
  list.find((item) => String(item.number) === positional[0]) ??
  fail('not found');

// GitLab marks a draft with a `Draft:` title prefix: the title decides the state.
const DRAFT_PREFIX = /^draft:\s*/i;
const shownTitle = (item: FakeItem): string =>
  github || !item.draft ? item.title : `Draft: ${item.title}`;

const prView = (pr: FakeItem) =>
  github
    ? {
        number: pr.number,
        url: pr.url,
        isDraft: pr.draft,
        title: pr.title,
        body: pr.body,
      }
    : {
        iid: pr.number,
        web_url: pr.url,
        draft: pr.draft,
        title: shownTitle(pr),
        description: pr.body,
      };
const issueView = (issue: FakeItem) =>
  github
    ? {
        number: issue.number,
        url: issue.url,
        title: issue.title,
        body: issue.body,
      }
    : {
        iid: issue.number,
        web_url: issue.url,
        title: issue.title,
        description: issue.body,
      };

const refuseLong = (title: string | undefined, body: string | undefined) => {
  if (title !== undefined && title.length > limits.title) {
    fail('title is too long');
  }
  if (body !== undefined && Buffer.byteLength(body) > limits.body) {
    fail('body is too long');
  }
};

const create = (
  list: FakeItem[],
  path: string,
  fields: Omit<FakeItem, 'number' | 'url' | 'state'>,
) => {
  const number = state.prs.length + state.issues.length + 1;
  const url = `${base}/${path}/${number}`;
  list.push({ number, url, state: 'open', ...fields });
  save();
  process.stdout.write(`Creating...\n${url}\n`);
};

const change = (item: FakeItem, patch: Partial<FakeItem>) => {
  Object.assign(
    item,
    Object.fromEntries(
      Object.entries(patch).filter(([, value]) => value !== undefined),
    ),
  );
  save();
};

const body = values['body'] ?? values['description'];
refuseLong(values['title'], body);

switch (command) {
  case 'pr list':
  case 'mr list': {
    const branch = values['head'] ?? values['source-branch'];
    print(
      state.prs
        .filter((pr) => pr.branch === branch && pr.state === 'open')
        .map(prView),
    );
    break;
  }
  case 'pr create':
    create(state.prs, 'pull', {
      branch: values['head'],
      baseBranch: values['base'],
      title: values['title']!,
      body: body ?? '',
      draft: switches.has('draft'),
    });
    break;
  case 'mr create': {
    const title = values['title']!;
    if (switches.has('draft') && !DRAFT_PREFIX.test(title)) {
      refuseLong(`Draft: ${title}`, undefined);
    }
    create(state.prs, '-/merge_requests', {
      branch: values['source-branch'],
      baseBranch: values['target-branch'],
      title: title.replace(DRAFT_PREFIX, ''),
      body: body ?? '',
      draft: DRAFT_PREFIX.test(title) || switches.has('draft'),
    });
    break;
  }
  case 'api': {
    if (!github) {
      const url = new URL(positional[0] ?? '', 'https://forge.invalid/');
      const [, pipelineId] =
        /^\/projects\/[^/]+\/pipelines\/(\d+)\/jobs$/.exec(url.pathname) ??
        fail('404 Not Found');
      const pipeline = state.prs.find(
        (pr) => String(pr.pipeline?.id) === pipelineId,
      );
      const perPage = Number(url.searchParams.get('per_page'));
      const start = (Number(url.searchParams.get('page')) - 1) * perPage;
      print(
        (pipeline?.jobs ?? [])
          .slice(start, start + perPage)
          .map((job) => ({ ...job, retried: job.retried ?? false })),
      );
      break;
    }
    const [, kind, number] =
      /^repos\/\{owner\}\/\{repo\}\/(pulls|issues)\/(\d+)$/.exec(
        positional[0] ?? '',
      ) ?? fail('HTTP 404');
    if (values['method'] !== 'PATCH') fail('HTTP 404');
    const list = kind === 'pulls' ? state.prs : state.issues;
    refuseLong(fields['title'], fields['body']);
    change(
      list.find((item) => String(item.number) === number) ?? fail('HTTP 404'),
      {
        baseBranch: fields['base'],
        title: fields['title'],
        body: fields['body'],
      },
    );
    break;
  }
  case 'pr ready':
    change(byNumber(state.prs), { draft: switches.has('undo') });
    break;
  case 'mr update': {
    const title = values['title'];
    // A title without the prefix makes the MR ready, as on GitLab.
    const draft = switches.has('draft')
      ? true
      : switches.has('ready')
        ? false
        : title === undefined
          ? undefined
          : DRAFT_PREFIX.test(title);
    change(byNumber(state.prs), {
      baseBranch: values['target-branch'],
      title: title?.replace(DRAFT_PREFIX, ''),
      body,
      draft,
    });
    break;
  }
  case 'pr view': {
    const pr = byNumber(state.prs);
    print({
      state: pr.state.toUpperCase(),
      statusCheckRollup: pr.rollup ?? [],
    });
    break;
  }
  case 'mr view': {
    const pr = byNumber(state.prs);
    print({
      state: pr.state === 'open' ? 'opened' : pr.state,
      head_pipeline: pr.pipeline ?? null,
    });
    break;
  }
  case 'issue list': {
    const size = Number(values['per-page'] ?? values['limit']);
    const start = (Number(values['page'] ?? 1) - 1) * size;
    print(
      state.issues
        .filter(
          (i) =>
            i.state === 'open' &&
            (values['label'] === undefined || i.label === values['label']),
        )
        .slice(start, start + size)
        .map(issueView),
    );
    break;
  }
  case 'issue create':
    if (!state.labels.includes(values['label']!)) fail('label not found');
    create(state.issues, github ? 'issues' : '-/issues', {
      label: values['label'],
      title: values['title']!,
      body: body ?? '',
    });
    break;
  case 'issue update':
    change(byNumber(state.issues), { title: values['title'], body });
    break;
  case 'label create': {
    const name = values['name'] ?? positional[0]!;
    if (state.labels.includes(name)) fail('label already exists');
    state.labels.push(name);
    save();
    break;
  }
  case 'auth status':
    if (!state.authenticated) fail('not logged in');
    break;
}
