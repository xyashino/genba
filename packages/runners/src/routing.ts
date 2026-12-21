import type { RunnerPort } from './runner.port.ts';

export const createRoutingRunner = (
  headless: RunnerPort,
  pane: RunnerPort,
  core?: RunnerPort,
): RunnerPort => {
  const owners = new Map<string, RunnerPort>();
  const ownerOf = (id: string): RunnerPort => owners.get(id) ?? headless;
  return {
    start: async (spec) => {
      const runner =
        spec.pane === undefined
          ? headless
          : spec.pane.mode === 'core'
            ? (core ?? pane)
            : pane;
      const handle = await runner.start(spec);
      owners.set(handle.id, runner);
      return handle;
    },
    abort: (handle) => ownerOf(handle.id).abort(handle),
    wait: (handle) => ownerOf(handle.id).wait(handle),
    send: (handle, text) =>
      ownerOf(handle.id).send?.(handle, text) ?? Promise.resolve(false),
    interrupt: (handle) =>
      ownerOf(handle.id).interrupt?.(handle) ?? Promise.resolve(false),
    closeFinished: async () => {
      await headless.closeFinished?.();
      await pane.closeFinished?.();
      await core?.closeFinished?.();
    },
  };
};
