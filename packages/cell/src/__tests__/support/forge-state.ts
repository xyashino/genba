export const FORGE_STATE_ENV = 'FAKE_FORGE_STATE';

export type FakeItem = {
  number: number;
  url: string;
  state: string;
  title: string;
  body: string;
  branch?: string;
  baseBranch?: string;
  draft?: boolean;
  label?: string;
  /** GitHub `statusCheckRollup` items, as `gh pr view --json statusCheckRollup` prints them */
  rollup?: unknown[];
  /** GitLab head pipeline and its jobs, as `glab mr view` and the jobs API print them */
  pipeline?: { id: number; status: string };
  jobs?: { name: string; status: string; retried?: boolean }[];
};

export type FakeForgeState = {
  calls: string[];
  failing: string[];
  authenticated: boolean;
  labels: string[];
  prs: FakeItem[];
  issues: FakeItem[];
};
