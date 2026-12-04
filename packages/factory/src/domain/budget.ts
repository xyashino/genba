// Unknown cost adds nothing: the total is a lower bound, never an estimate.
export const knownCostUsd = (costs: readonly (number | null)[]): number =>
  costs.reduce<number>(
    (total, cost) => (cost === null ? total : total + cost),
    0,
  );
